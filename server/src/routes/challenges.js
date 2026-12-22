import { Router } from "express";
import { randomUUID } from "crypto";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { cleanText, isEmail, assert, createHttpError } from "../validation/validate.js";
import { calculateOverallQuality } from "../lib/calc.js";
import { displayName, computeStreak } from "./leaderboard.js";
import { recomputeAndLog } from "./dashboard.js";
import {
  LAG_GAP,
  MAX_PENALTY_TIERS,
  normalizeChallenge,
  withChallenge,
  bagOf,
  utcKey,
  todayUtcKey,
  parseKey,
  addDays,
  diffDays,
  cleanDays,
  penaltiesOf,
  effectiveTiers,
  pushHistory,
  compareCategories,
} from "../lib/challenge.js";

const router = Router();
router.use(requireAuth);

// A head-to-head lives entirely in User.settings.challenge, so no schema
// migration is needed and the auth settings PATCH (which preserves unknown
// keys) cannot wipe it. Shape:
//   { outgoing, incoming, active, history: [], penalties: Tier[]|null }
// Invite = { id, fromUserId, fromName, toUserId, toName, startDate, days, createdAt }
// Active = { id, partnerId, partnerName, startDate, days, createdAt,
//            links: { categories, actions, results }, setupRev, startResetDone }
// Tier   = { id, label, detail, held }

const userSelect = {
  id: true,
  name: true,
  email: true,
  settings: true,
  categories: {
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      sortOrder: true,
      actions: {
        orderBy: { sortOrder: "asc" },
        select: { label: true, weight: true, current: true, target: true, invert: true },
      },
      results: {
        orderBy: { sortOrder: "asc" },
        select: { label: true, weight: true, current: true, target: true, invert: true },
      },
    },
  },
};

const maskEmail = (email) => {
  const [local, domain] = String(email || "").trim().toLowerCase().split("@");
  if (!local || !domain) return "";
  return `${local.slice(0, 2)}***@${domain}`;
};

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Optional invite start date: today .. today+30, defaults to tomorrow. */
function cleanStartDate(value, today) {
  const raw = cleanText(value, 10);
  if (!raw) return addDays(today, 1);
  const d = parseKey(raw);
  assert(
    DATE_KEY_RE.test(raw) && !Number.isNaN(d.getTime()) && utcKey(d) === raw,
    400,
    "Invalid start date"
  );
  assert(raw >= today && raw <= addDays(today, 30), 400, "Start date must be between today and 30 days from now");
  return raw;
}

function publicInvite(inv, direction) {
  const days = cleanDays(inv.days);
  const startDate = inv.startDate || addDays(todayUtcKey(), 1);
  return {
    id: inv.id,
    name: direction === "incoming" ? inv.fromName || "Partner" : inv.toName || "Partner",
    startDate,
    endDate: addDays(startDate, days - 1),
    days,
    createdAt: inv.createdAt || null,
  };
}

function metricsOf(user, logs, elapsedCount, expected) {
  const seen = new Set((logs || []).map((l) => utcKey(l.date)));
  const missedDays = Math.max(0, elapsedCount - seen.size);
  const percent = Math.max(0, Math.min(100, Math.round(calculateOverallQuality(user.categories))));
  return {
    name: displayName(user.name, user.email),
    percent,
    streak: computeStreak(bagOf(user.settings).activity),
    missedDays,
    lagPoints: 0,
    penaltyPoints: 0,
    expected,
    delta: percent - expected,
  };
}

/**
 * Day 1 reset: the moment a challenge enters its window, both accounts start
 * from 0% (actions, results and reward claims zeroed) without writing a
 * ProgressLog. Runs once per challenge and bumps setupRev so both clients
 * refresh their dashboards.
 */
async function startReset(me, act, today) {
  const meCh = normalizeChallenge(me.settings);
  const partner = await prisma.user.findUnique({
    where: { id: act.partnerId },
    select: {
      id: true,
      settings: true,
      categories: { select: { id: true } },
    },
  });

  const ops = [];
  const zero = (categories) => {
    const ids = (categories || []).map((c) => c.id);
    if (!ids.length) return;
    ops.push(
      prisma.action.updateMany({
        where: { categoryId: { in: ids } },
        data: { current: 0, lastResetAt: null },
      }),
      prisma.result.updateMany({ where: { categoryId: { in: ids } }, data: { current: 0 } }),
      prisma.reward.updateMany({
        where: { categoryId: { in: ids } },
        data: { claimed: false, claimedAt: null },
      })
    );
  };

  zero(me.categories);
  const partnerCh = partner ? normalizeChallenge(partner.settings) : null;
  const partnerIn = !!(partner && partnerCh?.active && partnerCh.active.id === act.id);
  if (partnerIn) zero(partner.categories);

  const rev =
    Math.max(Number(act.setupRev) || 0, partnerIn ? Number(partnerCh.active.setupRev) || 0 : 0) + 1;
  const stamp = new Date().toISOString();

  ops.push(
    prisma.user.update({
      where: { id: me.id },
      data: {
        settings: withChallenge(me.settings, {
          ...meCh,
          active: { ...act, startResetDone: true, startResetAt: stamp, setupRev: rev },
        }),
      },
    })
  );
  if (partnerIn) {
    ops.push(
      prisma.user.update({
        where: { id: partner.id },
        data: {
          settings: withChallenge(partner.settings, {
            ...partnerCh,
            active: { ...partnerCh.active, startResetDone: true, startResetAt: stamp, setupRev: rev },
          }),
        },
      })
    );
  }
  await prisma.$transaction(ops);
}

/**
 * Calendar facts about a challenge window, pure: status, day counters, the
 * expected percent and the elapsed days that count toward "missed". Elapsed
 * days are every challenge day strictly before today, capped at the last day
 * of the window. A day counts as missed when no ProgressLog row exists for it
 * (ProgressLog is only written when the member actually changes something).
 */
function challengeWindow(act, today) {
  const startDate = act.startDate;
  const days = cleanDays(act.days);
  const endDate = addDays(startDate, days - 1);

  let status = "active";
  let day = 0;
  let daysLeft = 0;
  if (today < startDate) {
    status = "upcoming";
    day = 0;
    daysLeft = days;
  } else if (today > endDate) {
    status = "finished";
    day = days;
    daysLeft = 0;
  } else {
    day = diffDays(startDate, today) + 1;
    daysLeft = days - day;
  }
  const expected =
    status === "upcoming" ? 0 : status === "finished" ? 100 : Math.min(100, Math.round((day / days) * 100));

  const yesterday = addDays(today, -1);
  const lastElapsed = yesterday < endDate ? yesterday : endDate;
  const hasElapsed = lastElapsed >= startDate;
  const elapsedCount = hasElapsed ? diffDays(startDate, lastElapsed) + 1 : 0;

  return { startDate, days, endDate, status, day, daysLeft, expected, lastElapsed, hasElapsed, elapsedCount };
}

function logWindowWhere(userId, win) {
  return { userId, date: { gte: parseKey(win.startDate), lte: parseKey(win.lastElapsed) } };
}

async function computeHeadToHead(me, partner, act, today, preloadedLogs = null) {
  const win = challengeWindow(act, today);
  const { startDate, endDate, days, status, day, daysLeft, expected, elapsedCount } = win;
  const [youLogs, partnerLogs] =
    preloadedLogs ||
    (win.hasElapsed
      ? await Promise.all([
          prisma.progressLog.findMany({ where: logWindowWhere(me.id, win), select: { date: true } }),
          prisma.progressLog.findMany({ where: logWindowWhere(partner.id, win), select: { date: true } }),
        ])
      : [[], []]);

  const you = metricsOf(me, youLogs, elapsedCount, expected);
  const them = metricsOf(partner, partnerLogs, elapsedCount, expected);
  const gap = you.percent - them.percent;

  // Penalty per category: a slot fills when any task/result inside that
  // category lags the partner's same item by at least LAG_GAP points.
  const categories = compareCategories(me.categories, partner.categories).map((c) => ({
    ...c,
    expected,
  }));
  you.lagPoints = categories.reduce((sum, c) => sum + c.youPenalty, 0);
  them.lagPoints = categories.reduce((sum, c) => sum + c.partnerPenalty, 0);
  you.penaltyPoints = you.missedDays + you.lagPoints;
  them.penaltyPoints = them.missedDays + them.lagPoints;

  return {
    id: act.id,
    startDate,
    endDate,
    days,
    status,
    day,
    daysLeft,
    expected,
    you,
    partner: them,
    gap,
    categories,
    setupRev: Number(act.setupRev) || 0,
  };
}

function archiveEntry(act, h, side, endedEarly, endedAt) {
  const youSide = side === "you" ? h.you : h.partner;
  const themSide = side === "you" ? h.partner : h.you;
  const gap = youSide.percent - themSide.percent;
  const result = gap > 0 ? "won" : gap < 0 ? "lost" : "tie";
  const winnerName = result === "tie" ? null : result === "won" ? youSide.name : themSide.name;
  return {
    id: act.id,
    startDate: h.startDate,
    endDate: h.endDate,
    days: h.days,
    endedAt,
    endedEarly: !!endedEarly,
    partnerName: themSide.name,
    you: {
      percent: youSide.percent,
      streak: youSide.streak,
      missedDays: youSide.missedDays,
      lagPoints: youSide.lagPoints,
      penaltyPoints: youSide.penaltyPoints,
    },
    partner: {
      percent: themSide.percent,
      streak: themSide.streak,
      missedDays: themSide.missedDays,
      lagPoints: themSide.lagPoints,
      penaltyPoints: themSide.penaltyPoints,
    },
    gap,
    result,
    winnerName,
    categories: (h.categories || []).map((c) => ({
      name: c.name,
      youPct: side === "you" ? c.youPct : c.partnerPct,
      partnerPct: side === "you" ? c.partnerPct : c.youPct,
      gap: side === "you" ? c.gap : -c.gap,
    })),
  };
}

/**
 * End a challenge for both sides: clear `active` and push a personal archive
 * entry into each member's history. Once active is cleared no further penalty
 * points accrue. The partner side is only touched if it still points at the
 * same challenge id.
 */
async function finishChallenge(me, partner, act, h, { endedEarly = false, today = todayUtcKey() } = {}) {
  const meCh = normalizeChallenge(me.settings);
  const meEntry = archiveEntry(act, h, "you", endedEarly, today);
  const ops = [
    prisma.user.update({
      where: { id: me.id },
      data: {
        settings: withChallenge(me.settings, {
          ...meCh,
          active: null,
          history: pushHistory(meCh.history, meEntry),
        }),
      },
    }),
  ];
  if (partner) {
    const partnerCh = normalizeChallenge(partner.settings);
    if (partnerCh.active && partnerCh.active.id === act.id) {
      const partnerEntry = archiveEntry(act, h, "partner", endedEarly, today);
      ops.push(
        prisma.user.update({
          where: { id: partner.id },
          data: {
            settings: withChallenge(partner.settings, {
              ...partnerCh,
              active: null,
              history: pushHistory(partnerCh.history, partnerEntry),
            }),
          },
        })
      );
    }
  }
  await prisma.$transaction(ops);
  return meEntry;
}

async function buildStatus(me, { allowReset = true, preloaded = null } = {}) {
  const today = todayUtcKey();
  const ch = normalizeChallenge(me.settings);
  const penaltyList = penaltiesOf(ch);
  const base = {
    today,
    tiers: effectiveTiers(penaltyList),
    penalties: penaltyList,
    lagGap: LAG_GAP,
    incoming: ch.incoming ? publicInvite(ch.incoming, "incoming") : null,
    outgoing: ch.outgoing ? publicInvite(ch.outgoing, "outgoing") : null,
    active: null,
    history: ch.history,
  };
  if (!ch.active) return base;

  const act = ch.active;
  const startDate = act.startDate;
  const days = cleanDays(act.days);
  const endDate = addDays(startDate, days - 1);

  // Day 1: zero both accounts once, then re-read me and continue without
  // risking another reset pass.
  if (allowReset && !act.startResetDone && today >= startDate && today <= endDate) {
    await startReset(me, act, today);
    const fresh = await prisma.user.findUnique({ where: { id: me.id }, select: userSelect });
    if (fresh) return buildStatus(fresh, { allowReset: false });
  }

  // `preloaded` carries the partner row and both progress-log lists when the
  // caller already fetched them in parallel with `me` (loadStatus does).
  const partner = preloaded
    ? preloaded.partner
    : await prisma.user.findUnique({ where: { id: act.partnerId }, select: userSelect });
  if (!partner) return base;

  const h = await computeHeadToHead(me, partner, act, today, preloaded ? preloaded.logs : null);

  // Natural finish: archive both sides and stop showing the challenge.
  if (h.status === "finished") {
    const entry = await finishChallenge(me, partner, act, h, { endedEarly: false, today });
    return { ...base, history: pushHistory(ch.history, entry), active: null };
  }

  return { ...base, active: h };
}

/**
 * Every DB round-trip is slow (~0.6s), so read the tiny settings row first
 * only to learn whether there is an active challenge and whether it still
 * needs its Day-1 reset. No challenge: that row is all we need. Active: fetch
 * me, the partner and both progress-log lists in ONE parallel batch, then
 * build the status without touching the database again. The Day-1 reset path
 * stays sequential because it writes before re-reading.
 */
async function loadStatus(userId) {
  const light = await prisma.user.findUnique({ where: { id: userId }, select: { settings: true } });
  if (!light) throw createHttpError(404, "User not found");

  const ch = normalizeChallenge(light.settings);
  const act = ch.active;
  if (!act) return buildStatus({ id: userId, settings: light.settings }, { allowReset: false });

  const today = todayUtcKey();
  const win = challengeWindow(act, today);
  const needsReset = !act.startResetDone && today >= win.startDate && today <= win.endDate;
  if (needsReset) {
    const me = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
    if (!me) throw createHttpError(404, "User not found");
    return buildStatus(me);
  }

  const partnerId = act.partnerId;
  const [me, partner, youLogs, partnerLogs] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: userSelect }),
    partnerId
      ? prisma.user.findUnique({ where: { id: partnerId }, select: userSelect })
      : Promise.resolve(null),
    win.hasElapsed
      ? prisma.progressLog.findMany({ where: logWindowWhere(userId, win), select: { date: true } })
      : Promise.resolve([]),
    win.hasElapsed && partnerId
      ? prisma.progressLog.findMany({ where: logWindowWhere(partnerId, win), select: { date: true } })
      : Promise.resolve([]),
  ]);
  if (!me) throw createHttpError(404, "User not found");
  return buildStatus(me, {
    allowReset: false,
    preloaded: { partner, logs: [youLogs, partnerLogs] },
  });
}

/**
 * Give the invitee a fresh copy of the inviter's setup: same categories,
 * actions, results and rewards, all progress zeroed and no reward claimed.
 * Explicit ids are generated up front so reward links (linkedActionId /
 * linkedResultId) can be remapped to the new rows, and both link directions
 * are returned so later structural edits can be reconciled by id.
 */
async function copySetup(sourceCategories, userId) {
  await prisma.category.deleteMany({ where: { userId } });

  const forward = { categories: {}, actions: {}, results: {} };
  const backward = { categories: {}, actions: {}, results: {} };

  for (const cat of sourceCategories) {
    const catId = randomUUID();
    forward.categories[cat.id] = catId;
    backward.categories[catId] = cat.id;

    const actionIds = new Map();
    const actions = (cat.actions || []).map((a, i) => {
      const id = randomUUID();
      actionIds.set(a.id, id);
      forward.actions[a.id] = id;
      backward.actions[id] = a.id;
      return {
        id,
        label: a.label,
        weight: a.weight,
        current: 0,
        target: a.target,
        unit: a.unit,
        incrementBy: a.incrementBy,
        resetType: a.resetType,
        actionType: a.actionType,
        invert: a.invert,
        lastResetAt: null,
        sortOrder: i,
      };
    });

    const resultIds = new Map();
    const results = (cat.results || []).map((r, i) => {
      const id = randomUUID();
      resultIds.set(r.id, id);
      forward.results[r.id] = id;
      backward.results[id] = r.id;
      return {
        id,
        label: r.label,
        current: 0,
        target: r.target,
        unit: r.unit,
        weight: r.weight,
        invert: r.invert,
        isBadge: r.isBadge,
        sortOrder: i,
      };
    });

    const rewards = (cat.rewards || []).map((rw) => ({
      id: randomUUID(),
      name: rw.name,
      cost: rw.cost,
      thresholdType: rw.thresholdType,
      period: rw.period,
      linkedActionId: rw.linkedActionId ? actionIds.get(rw.linkedActionId) || null : null,
      linkedResultId: rw.linkedResultId ? resultIds.get(rw.linkedResultId) || null : null,
      linkedPercent: rw.linkedPercent,
      price: rw.price,
      claimed: false,
      claimedAt: null,
    }));

    await prisma.category.create({
      data: {
        id: catId,
        userId,
        name: cat.name,
        slug: cat.slug,
        dotColor: cat.dotColor,
        sortOrder: cat.sortOrder,
        expanded: cat.expanded,
        fullWidth: cat.fullWidth,
        actions: { create: actions },
        results: { create: results },
        rewards: { create: rewards },
      },
    });
  }

  return { forward, backward };
}

/** Current challenge state for the signed-in member. */
router.get("/", async (req, res, next) => {
  try {
    return res.json(await loadStatus(req.user.id));
  } catch (err) {
    next(err);
  }
});

/**
 * Members you can invite, for the partner picker. Display names and ids only —
 * emails never leave the server (duplicate names get a masked email hint) —
 * and the signed-in member is excluded.
 */
router.get("/users", async (req, res, next) => {
  try {
    const q = cleanText(req.query?.q, 60).toLowerCase();
    const users = await prisma.user.findMany({
      select: { id: true, name: true, email: true },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    const filtered = users
      .filter((u) => u.id !== req.user.id)
      .filter((u) => {
        if (!q) return true;
        const shown = displayName(u.name, u.email).toLowerCase();
        const raw = String(u.name || "").toLowerCase();
        const local = String(u.email || "").split("@")[0].toLowerCase();
        return shown.includes(q) || raw.includes(q) || local.includes(q);
      });
    // Members who share a display name get a masked email hint so the picker
    // can tell them apart without exposing full addresses.
    const nameCounts = new Map();
    for (const u of users) {
      const key = displayName(u.name, u.email).toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    }
    const entries = filtered
      .map((u) => {
        const shown = displayName(u.name, u.email);
        const dup = (nameCounts.get(shown.toLowerCase()) || 0) > 1;
        return { id: u.id, name: shown, ...(dup ? { hint: maskEmail(u.email) } : {}) };
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 20);
    return res.json({ users: entries });
  } catch (err) {
    next(err);
  }
});

/** Invite a partner by picked member id, email or account name. */
router.post("/invite", async (req, res, next) => {
  try {
    const partnerId = cleanText(req.body?.partnerId, 64);
    const email = cleanText(req.body?.email, 100).toLowerCase();
    const name = cleanText(req.body?.name, 100);
    const days = cleanDays(req.body?.days);
    assert(partnerId || email || name, 400, "Pick a member or enter an email or name");

    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");

    let target = null;
    if (partnerId) {
      target = await prisma.user.findUnique({ where: { id: partnerId } });
      if (!target) throw createHttpError(404, "That member no longer exists");
    } else if (email) {
      assert(isEmail(email), 400, "Invalid email address");
      target = await prisma.user.findUnique({ where: { email } });
    } else {
      const matches = await prisma.user.findMany({
        where: { name: { equals: name, mode: "insensitive" } },
        take: 2,
      });
      assert(matches.length <= 1, 409, `More than one member is named ${name} — pick them from the list or invite by email`);
      target = matches[0] || null;
    }
    if (!target) {
      throw createHttpError(404, email ? "No Paceline account with that email" : "No Paceline account with that name");
    }
    assert(target.id !== me.id, 400, "You cannot invite yourself");

    const meCh = normalizeChallenge(me.settings);
    assert(!meCh.active, 409, "You are already in a challenge");
    assert(!meCh.outgoing, 409, "You already have a pending invite — cancel it first");

    const targetName = displayName(target.name, target.email);
    const targetCh = normalizeChallenge(target.settings);
    assert(!targetCh.active, 409, `${targetName} is already in a challenge`);
    assert(
      !targetCh.incoming || targetCh.incoming.fromUserId === me.id,
      409,
      `${targetName} already has a pending invite from someone else`
    );

    const today = todayUtcKey();
    const startDate = cleanStartDate(req.body?.startDate, today);
    const createdAt = new Date().toISOString();
    const id = randomUUID();

    await prisma.user.update({
      where: { id: me.id },
      data: {
        settings: withChallenge(me.settings, {
          ...meCh,
          outgoing: {
            id,
            toUserId: target.id,
            toName: targetName,
            startDate,
            days,
            createdAt,
          },
        }),
      },
    });
    await prisma.user.update({
      where: { id: target.id },
      data: {
        settings: withChallenge(target.settings, {
          ...targetCh,
          incoming: {
            id,
            fromUserId: me.id,
            fromName: displayName(me.name, me.email),
            startDate,
            days,
            createdAt,
          },
        }),
      },
    });

    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

/** Accept or decline the pending invite. Accepting copies the inviter's setup. */
router.post("/respond", async (req, res, next) => {
  try {
    const accept = req.body?.accept === true;
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");

    const meCh = normalizeChallenge(me.settings);
    const inv = meCh.incoming;
    assert(inv && inv.id, 400, "No pending invite");

    if (!accept) {
      await prisma.user.update({
        where: { id: me.id },
        data: { settings: withChallenge(me.settings, { ...meCh, incoming: null }) },
      });
      const inviter = await prisma.user.findUnique({ where: { id: inv.fromUserId } });
      if (inviter) {
        const invCh = normalizeChallenge(inviter.settings);
        if (invCh.outgoing && invCh.outgoing.id === inv.id) {
          await prisma.user.update({
            where: { id: inviter.id },
            data: { settings: withChallenge(inviter.settings, { ...invCh, outgoing: null }) },
          });
        }
      }
      return res.json(await loadStatus(me.id));
    }

    assert(!meCh.active, 409, "You are already in a challenge");
    const inviter = await prisma.user.findUnique({
      where: { id: inv.fromUserId },
      include: {
        categories: {
          orderBy: { sortOrder: "asc" },
          include: {
            actions: { orderBy: { sortOrder: "asc" } },
            results: { orderBy: { sortOrder: "asc" } },
            rewards: true,
          },
        },
      },
    });
    if (!inviter) throw createHttpError(404, "The inviter account no longer exists");

    const invCh = normalizeChallenge(inviter.settings);
    assert(invCh.outgoing && invCh.outgoing.id === inv.id, 409, "This invite is no longer valid");
    assert(!invCh.active, 409, "The inviter is already in another challenge");

    // If the invite sat unanswered past its planned start, the clock starts on
    // the day it is accepted instead of back-dating missed days.
    const today = todayUtcKey();
    const startDate = inv.startDate && inv.startDate >= today ? inv.startDate : today;
    const days = cleanDays(inv.days);
    const createdAt = inv.createdAt || new Date().toISOString();

    const { forward, backward } = await copySetup(inviter.categories, me.id);

    const shared = { id: inv.id, startDate, days, createdAt, setupRev: 1, startResetDone: false };
    const meActive = {
      ...shared,
      partnerId: inviter.id,
      partnerName: displayName(inviter.name, inviter.email),
      links: backward,
    };
    const inviterActive = {
      ...shared,
      partnerId: me.id,
      partnerName: displayName(me.name, me.email),
      links: forward,
    };

    await prisma.user.update({
      where: { id: me.id },
      data: {
        settings: withChallenge(me.settings, {
          ...meCh,
          outgoing: null,
          incoming: null,
          active: meActive,
        }),
      },
    });
    await prisma.user.update({
      where: { id: inviter.id },
      data: {
        settings: withChallenge(inviter.settings, {
          ...invCh,
          outgoing: null,
          incoming: null,
          active: inviterActive,
        }),
      },
    });

    // Persist fresh scores for both sides (best effort — never fail the accept).
    // When the window starts today the invitee's zeroed setup must not write a
    // progress log, and the inviter keeps pre-start progress until Day 1.
    const persist = startDate > today;
    await Promise.allSettled([
      recomputeAndLog(me.id, 0, new Date(), { persist }),
      recomputeAndLog(inviter.id, 0, new Date(), { persist }),
    ]);

    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

/** Withdraw the outgoing invite. */
router.post("/cancel", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");

    const meCh = normalizeChallenge(me.settings);
    assert(meCh.outgoing, 400, "No pending invite to cancel");
    const out = meCh.outgoing;

    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...meCh, outgoing: null }) },
    });
    const target = await prisma.user.findUnique({ where: { id: out.toUserId } });
    if (target) {
      const targetCh = normalizeChallenge(target.settings);
      if (targetCh.incoming && targetCh.incoming.id === out.id) {
        await prisma.user.update({
          where: { id: target.id },
          data: { settings: withChallenge(target.settings, { ...targetCh, incoming: null }) },
        });
      }
    }

    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

/** End the active challenge for both sides and archive it to history. */
router.post("/leave", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: userSelect });
    if (!me) throw createHttpError(404, "User not found");

    const meCh = normalizeChallenge(me.settings);
    assert(meCh.active, 400, "You are not in a challenge");
    const act = meCh.active;
    const today = todayUtcKey();

    const partner = await prisma.user.findUnique({ where: { id: act.partnerId }, select: userSelect });
    if (!partner) {
      await prisma.user.update({
        where: { id: me.id },
        data: { settings: withChallenge(me.settings, { ...meCh, active: null }) },
      });
    } else {
      const h = await computeHeadToHead(me, partner, act, today);
      await finishChallenge(me, partner, act, h, { endedEarly: h.status !== "finished", today });
    }

    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

/** Clear this member's past-challenge history (or one entry with ?id=). */
router.delete("/history", async (req, res, next) => {
  try {
    const id = cleanText(req.query?.id, 100);
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");
    const ch = normalizeChallenge(me.settings);
    const history = id ? ch.history.filter((h) => h && h.id !== id) : [];
    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...ch, history }) },
    });
    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

// ---- Penalty tier list (per member, editable, like rewards) -----------------

router.post("/penalties", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");
    const ch = normalizeChallenge(me.settings);
    const list = penaltiesOf(ch);
    const label = cleanText(req.body?.label, 120);
    const detail = cleanText(req.body?.detail, 160);
    assert(label, 400, "Penalty label is required");
    assert(list.length < MAX_PENALTY_TIERS, 400, `Penalty list is full (${MAX_PENALTY_TIERS} max)`);

    const nextList = [...list, { id: randomUUID(), label, detail, held: false }];
    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...ch, penalties: nextList }) },
    });
    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

router.post("/penalties/reorder", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");
    const ch = normalizeChallenge(me.settings);
    const list = penaltiesOf(ch);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === "string") : [];
    assert(ids.length > 0, 400, "ids must be a non-empty array");

    const byId = new Map(list.map((t) => [t.id, t]));
    const seen = new Set();
    const nextList = [];
    for (const id of ids) {
      if (!byId.has(id) || seen.has(id)) continue;
      seen.add(id);
      nextList.push(byId.get(id));
    }
    for (const t of list) if (!seen.has(t.id)) nextList.push(t);

    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...ch, penalties: nextList }) },
    });
    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

router.patch("/penalties/:id", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");
    const ch = normalizeChallenge(me.settings);
    const list = penaltiesOf(ch);
    const target = list.find((t) => t.id === req.params.id);
    if (!target) throw createHttpError(404, "Penalty tier not found");

    let label = target.label;
    let detail = target.detail;
    let held = target.held;
    if (req.body?.label !== undefined) {
      label = cleanText(req.body.label, 120);
      assert(label, 400, "Penalty label cannot be empty");
    }
    if (req.body?.detail !== undefined) detail = cleanText(req.body.detail, 160);
    if (req.body?.held !== undefined) held = req.body.held === true;

    const nextList = list.map((t) => (t.id === target.id ? { ...t, label, detail, held } : t));
    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...ch, penalties: nextList }) },
    });
    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

router.delete("/penalties/:id", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");
    const ch = normalizeChallenge(me.settings);
    const list = penaltiesOf(ch);
    const nextList = list.filter((t) => t.id !== req.params.id);
    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...ch, penalties: nextList }) },
    });
    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

export default router;
