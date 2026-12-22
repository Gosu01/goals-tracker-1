import { Router } from "express";
import { randomUUID } from "crypto";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { cleanText, isEmail, assert, createHttpError } from "../validation/validate.js";
import {
  calculateOverallQuality,
  calculateCategoryPercent,
  calculateActionPercent,
  calculateResultPercent,
} from "../lib/calc.js";
import { displayName, computeStreak } from "./leaderboard.js";
import { recomputeAndLog } from "./dashboard.js";

const router = Router();
router.use(requireAuth);

// A 30-day head-to-head lives entirely in User.settings.challenge, so no schema
// migration is needed and the auth settings PATCH (which now preserves unknown
// keys) cannot wipe it. Shape:
//   { outgoing: Invite|null, incoming: Invite|null, active: Active|null }
// Invite = { id, fromUserId, fromName, toUserId, toName, startDate, days, createdAt }
// Active = { id, partnerId, partnerName, startDate, days, createdAt }

const DAY_MS = 86400000;
const DEFAULT_DAYS = 30;
const MIN_DAYS = 1;
const MAX_DAYS = 90;
// A single task/result counts as "lagging" when it sits at least this many
// percentage points behind the partner's same item. Small gaps are noise; a
// big gap fills the penalty slot of that category.
const LAG_GAP = 25;

// Penalties are shown exactly like rewards: a tier list, with a chip on every
// tier a player has already "unlocked" (i.e. owes).
const PENALTY_TIERS = [
  { points: 1, label: "10 push-ups or a 10-minute walk", detail: "Do it right after you see this." },
  { points: 2, label: "Write 3 things you are grateful for", detail: "Send them to your partner." },
  { points: 3, label: "No social media for 24 hours", detail: "Apps off the home screen." },
  { points: 4, label: "Wake up 30 minutes earlier tomorrow", detail: "Spend the extra time on your payout block." },
  { points: 5, label: "Do your partner's most-hated chore", detail: "Their pick, your effort." },
  { points: 6, label: "No sugar / no eating out for 24 hours", detail: "Home food only." },
  { points: 7, label: "Send a 5-line voice note of what you shipped", detail: "To your partner, before midnight." },
  { points: 8, label: "Buy or cook your partner a meal", detail: "Their choice." },
  { points: 9, label: "30 minutes of deep cleaning or a 5 km run", detail: "Partner picks which one." },
  { points: 10, label: "Public forfeit: post your Day-30 review and shout out the winner", detail: "Plus the tier 8 treat." },
];

const userSelect = {
  id: true,
  name: true,
  email: true,
  settings: true,
  categories: {
    select: {
      name: true,
      actions: {
        select: { label: true, weight: true, current: true, target: true, invert: true },
      },
      results: {
        select: { label: true, weight: true, current: true, target: true, invert: true },
      },
    },
  },
};

const bagOf = (settings) =>
  settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {};

function normalizeChallenge(settings) {
  const raw = bagOf(settings).challenge;
  const c = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    outgoing: c.outgoing || null,
    incoming: c.incoming || null,
    active: c.active || null,
  };
}

const withChallenge = (settings, challenge) => ({ ...bagOf(settings), challenge });

const utcKey = (d) => new Date(d).toISOString().slice(0, 10);
const todayUtcKey = () => utcKey(new Date());
const parseKey = (k) => new Date(`${k}T00:00:00.000Z`);
const addDays = (k, n) => utcKey(new Date(parseKey(k).getTime() + n * DAY_MS));
const diffDays = (a, b) => Math.round((parseKey(b) - parseKey(a)) / DAY_MS);

function cleanDays(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_DAYS;
  return Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(n)));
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

const normKey = (value) => String(value || "").trim().toLowerCase();
const clampPct = (value) => Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

// Real categories only: the Rewards list and categories with no actions are
// not part of the race score (same filter as calculateOverallQuality).
const raceCategories = (categories) =>
  (categories || []).filter(
    (c) => (c.actions || []).length > 0 && normKey(c.name) !== "rewards"
  );

function itemsOf(cat) {
  return [
    ...(cat.actions || []).map((a) => ({
      kind: "action",
      label: a.label,
      pct: clampPct(calculateActionPercent(a)),
    })),
    ...(cat.results || []).map((r) => ({
      kind: "result",
      label: r.label,
      pct: clampPct(calculateResultPercent(r)),
    })),
  ];
}

/**
 * Per-category head-to-head. Categories are matched by name (the invitee gets
 * a copy of the inviter's setup, so names and task labels line up). A task or
 * result is "lagging" when it sits at least LAG_GAP points behind the partner's
 * same item; every lagging item adds one penalty point to that category's slot.
 * Only lagging labels are ever exposed — never the full task list.
 */
function compareCategories(youCats, partnerCats) {
  const youActive = raceCategories(youCats);
  const themActive = raceCategories(partnerCats);
  const themByName = new Map(themActive.map((c) => [normKey(c.name), c]));
  const used = new Set();

  return youActive.map((yc, i) => {
    let pc = themByName.get(normKey(yc.name)) || null;
    if (pc) used.add(pc);
    else if (themActive[i] && !used.has(themActive[i])) {
      pc = themActive[i];
      used.add(pc);
    }

    const youPct = Math.round(clampPct(calculateCategoryPercent(yc)));
    const partnerPct = pc ? Math.round(clampPct(calculateCategoryPercent(pc))) : 0;

    const themItems = pc ? itemsOf(pc) : [];
    const themByKey = new Map(
      themItems.map((it) => [`${it.kind}:${normKey(it.label)}`, it])
    );

    const lagging = [];
    let youPenalty = 0;
    let partnerPenalty = 0;
    for (const yi of itemsOf(yc)) {
      const ti = themByKey.get(`${yi.kind}:${normKey(yi.label)}`);
      if (!ti) continue;
      const y = Math.round(yi.pct);
      const t = Math.round(ti.pct);
      if (y - t >= LAG_GAP) {
        lagging.push({ label: yi.label, side: "you", youPct: y, partnerPct: t });
        youPenalty += 1;
      } else if (t - y >= LAG_GAP) {
        lagging.push({ label: yi.label, side: "partner", youPct: y, partnerPct: t });
        partnerPenalty += 1;
      }
    }

    return {
      name: yc.name,
      youPct,
      partnerPct,
      gap: youPct - partnerPct,
      youPenalty,
      partnerPenalty,
      lagging,
    };
  });
}

function metricsOf(user, logs, elapsedCount) {
  const seen = new Set((logs || []).map((l) => utcKey(l.date)));
  const missedDays = Math.max(0, elapsedCount - seen.size);
  return {
    name: displayName(user.name, user.email),
    percent: Math.max(0, Math.min(100, Math.round(calculateOverallQuality(user.categories)))),
    streak: computeStreak(bagOf(user.settings).activity),
    missedDays,
    lagPoints: 0,
    penaltyPoints: 0,
  };
}

async function buildStatus(me) {
  const today = todayUtcKey();
  const ch = normalizeChallenge(me.settings);
  const base = {
    today,
    tiers: PENALTY_TIERS,
    lagGap: LAG_GAP,
    incoming: ch.incoming ? publicInvite(ch.incoming, "incoming") : null,
    outgoing: ch.outgoing ? publicInvite(ch.outgoing, "outgoing") : null,
    active: null,
  };
  if (!ch.active) return base;

  const act = ch.active;
  const partner = await prisma.user.findUnique({ where: { id: act.partnerId }, select: userSelect });
  if (!partner) return base;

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

  // Elapsed days that count toward "missed": every challenge day strictly
  // before today, capped at the last day of the window. A day counts as missed
  // when no ProgressLog row exists for it (ProgressLog is only written when the
  // member actually changes something).
  const yesterday = addDays(today, -1);
  const lastElapsed = yesterday < endDate ? yesterday : endDate;
  const hasElapsed = lastElapsed >= startDate;
  const elapsedCount = hasElapsed ? diffDays(startDate, lastElapsed) + 1 : 0;
  const [youLogs, partnerLogs] = hasElapsed
    ? await Promise.all([
        prisma.progressLog.findMany({
          where: { userId: me.id, date: { gte: parseKey(startDate), lte: parseKey(lastElapsed) } },
          select: { date: true },
        }),
        prisma.progressLog.findMany({
          where: { userId: partner.id, date: { gte: parseKey(startDate), lte: parseKey(lastElapsed) } },
          select: { date: true },
        }),
      ])
    : [[], []];

  const you = metricsOf(me, youLogs, elapsedCount);
  const them = metricsOf(partner, partnerLogs, elapsedCount);
  const gap = you.percent - them.percent;

  // Penalty per category: a slot fills when any task/result inside that
  // category lags the partner's same item by at least LAG_GAP points.
  const categories = compareCategories(me.categories, partner.categories);
  you.lagPoints = categories.reduce((sum, c) => sum + c.youPenalty, 0);
  them.lagPoints = categories.reduce((sum, c) => sum + c.partnerPenalty, 0);
  you.penaltyPoints = you.missedDays + you.lagPoints;
  them.penaltyPoints = them.missedDays + them.lagPoints;

  return {
    ...base,
    active: {
      id: act.id,
      startDate,
      endDate,
      days,
      status,
      day,
      daysLeft,
      you,
      partner: them,
      gap,
      categories,
    },
  };
}

async function loadStatus(userId) {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
  if (!me) throw createHttpError(404, "User not found");
  return buildStatus(me);
}

/**
 * Give the invitee a fresh copy of the inviter's setup: same categories,
 * actions, results and rewards, all progress zeroed and no reward claimed.
 * Explicit ids are generated up front so reward links (linkedActionId /
 * linkedResultId) can be remapped to the new rows.
 */
async function copySetup(sourceCategories, userId) {
  await prisma.category.deleteMany({ where: { userId } });

  for (const cat of sourceCategories) {
    const actionIds = new Map();
    const resultIds = new Map();

    const actions = (cat.actions || []).map((a, i) => {
      const id = randomUUID();
      actionIds.set(a.id, id);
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

    const results = (cat.results || []).map((r, i) => {
      const id = randomUUID();
      resultIds.set(r.id, id);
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
        id: randomUUID(),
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
 * emails never leave the server, and the signed-in member is excluded.
 */
router.get("/users", async (req, res, next) => {
  try {
    const q = cleanText(req.query?.q, 60).toLowerCase();
    const users = await prisma.user.findMany({
      select: { id: true, name: true, email: true },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    const entries = users
      .filter((u) => u.id !== req.user.id)
      .filter((u) => {
        if (!q) return true;
        const shown = displayName(u.name, u.email).toLowerCase();
        const raw = String(u.name || "").toLowerCase();
        const local = String(u.email || "").split("@")[0].toLowerCase();
        return shown.includes(q) || raw.includes(q) || local.includes(q);
      })
      .map((u) => ({ id: u.id, name: displayName(u.name, u.email) }))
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
      target = await prisma.user.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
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

    const startDate = addDays(todayUtcKey(), 1);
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

    await copySetup(inviter.categories, me.id);

    const shared = { id: inv.id, startDate, days, createdAt };
    await prisma.user.update({
      where: { id: me.id },
      data: {
        settings: withChallenge(me.settings, {
          outgoing: null,
          incoming: null,
          active: { ...shared, partnerId: inviter.id, partnerName: displayName(inviter.name, inviter.email) },
        }),
      },
    });
    await prisma.user.update({
      where: { id: inviter.id },
      data: {
        settings: withChallenge(inviter.settings, {
          outgoing: null,
          incoming: null,
          active: { ...shared, partnerId: me.id, partnerName: displayName(me.name, me.email) },
        }),
      },
    });

    // Persist fresh scores for both sides (best effort — never fail the accept).
    await Promise.allSettled([recomputeAndLog(me.id), recomputeAndLog(inviter.id)]);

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

/** End the active challenge for both sides. */
router.post("/leave", async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!me) throw createHttpError(404, "User not found");

    const meCh = normalizeChallenge(me.settings);
    assert(meCh.active, 400, "You are not in a challenge");
    const act = meCh.active;

    await prisma.user.update({
      where: { id: me.id },
      data: { settings: withChallenge(me.settings, { ...meCh, active: null }) },
    });
    const partner = await prisma.user.findUnique({ where: { id: act.partnerId } });
    if (partner) {
      const partnerCh = normalizeChallenge(partner.settings);
      if (partnerCh.active && partnerCh.active.id === act.id) {
        await prisma.user.update({
          where: { id: partner.id },
          data: { settings: withChallenge(partner.settings, { ...partnerCh, active: null }) },
        });
      }
    }

    return res.json(await loadStatus(me.id));
  } catch (err) {
    next(err);
  }
});

export default router;
