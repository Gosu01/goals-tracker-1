// While a challenge is live, the two members race on the SAME task structure.
// Any structural edit on one side (category/action/result add, edit, move,
// delete, reorder) is reconciled onto the partner in one transaction. Only the
// definition is synced — progress counters (current / lastResetAt), reward
// claims and rewards themselves stay local to each account.
import { randomUUID } from "crypto";
import { prisma } from "./prisma.js";
import {
  cleanDays,
  normalizeChallenge,
  withChallenge,
  addDays,
  todayUtcKey,
  normKey,
} from "./challenge.js";
import { recomputeAndLog } from "../routes/dashboard.js";

const structureSelect = {
  settings: true,
  categories: {
    orderBy: { sortOrder: "asc" },
    include: {
      actions: { orderBy: { sortOrder: "asc" } },
      results: { orderBy: { sortOrder: "asc" } },
    },
  },
};

const emptyLinks = () => ({ categories: {}, actions: {}, results: {} });

function readLinks(act) {
  const raw = act && act.links && typeof act.links === "object" && !Array.isArray(act.links) ? act.links : {};
  const pick = (m) => (m && typeof m === "object" && !Array.isArray(m) ? { ...m } : {});
  return { categories: pick(raw.categories), actions: pick(raw.actions), results: pick(raw.results) };
}

function sameMap(a, b) {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => a[k] === b[k]);
}

const sameLinks = (a, b) =>
  sameMap(a.categories, b.categories) && sameMap(a.actions, b.actions) && sameMap(a.results, b.results);

function uniqueSlug(base, used) {
  const raw = typeof base === "string" ? base.trim() : "";
  if (!raw) return null;
  let candidate = raw;
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${raw}-${i}`;
    i += 1;
  }
  used.add(candidate);
  return candidate;
}

const actionFields = (a) => ({
  label: a.label,
  weight: a.weight,
  target: a.target,
  unit: a.unit ?? null,
  incrementBy: a.incrementBy ?? 1,
  resetType: a.resetType ?? "monthly",
  actionType: a.actionType ?? "count",
  invert: a.invert === true,
});

const resultFields = (r) => ({
  label: r.label,
  target: r.target,
  unit: r.unit ?? null,
  weight: r.weight ?? 0,
  invert: r.invert === true,
  isBadge: r.isBadge === true,
});

const actionDiffers = (existing, next, categoryId, sortOrder) =>
  existing.label !== next.label ||
  existing.weight !== next.weight ||
  existing.target !== next.target ||
  (existing.unit ?? null) !== next.unit ||
  existing.incrementBy !== next.incrementBy ||
  existing.resetType !== next.resetType ||
  existing.actionType !== next.actionType ||
  existing.invert !== next.invert ||
  existing.categoryId !== categoryId ||
  existing.sortOrder !== sortOrder;

const resultDiffers = (existing, next, categoryId, sortOrder) =>
  existing.label !== next.label ||
  existing.target !== next.target ||
  (existing.unit ?? null) !== next.unit ||
  existing.weight !== next.weight ||
  existing.invert !== next.invert ||
  existing.isBadge !== next.isBadge ||
  existing.categoryId !== categoryId ||
  existing.sortOrder !== sortOrder;

/**
 * Push the actor's challenge structure onto the partner. Best effort: never
 * throws to the caller. Returns true when something was written.
 */
export async function syncChallengeStructure(userId) {
  let stage = "start";
  try {
    stage = "load-actor";
    const actor = await prisma.user.findUnique({ where: { id: userId }, select: structureSelect });
    if (!actor) return false;
    const actorCh = normalizeChallenge(actor.settings);
    const act = actorCh.active;
    if (!act || !act.partnerId || !act.startDate) return false;

    const today = todayUtcKey();
    const endDate = addDays(act.startDate, cleanDays(act.days) - 1);
    if (today > endDate) return false;

    stage = "load-partner";
    const partner = await prisma.user.findUnique({ where: { id: act.partnerId }, select: structureSelect });
    if (!partner) return false;
    const partnerCh = normalizeChallenge(partner.settings);
    const partnerAct = partnerCh.active;
    if (!partnerAct || partnerAct.id !== act.id) return false;

    stage = "plan";

    const actorCats = actor.categories || [];
    const partnerCats = partner.categories || [];

    const oldForward = readLinks(act);
    const oldBackward = readLinks(partnerAct);
    const catLink = oldForward.categories;
    const actionLink = oldForward.actions;
    const resultLink = oldForward.results;

    const partnerCatById = new Map(partnerCats.map((c) => [c.id, c]));
    const partnerActionById = new Map();
    const partnerResultById = new Map();
    const partnerActionsByCat = new Map();
    const partnerResultsByCat = new Map();
    for (const pc of partnerCats) {
      partnerActionsByCat.set(pc.id, [...(pc.actions || [])]);
      partnerResultsByCat.set(pc.id, [...(pc.results || [])]);
      for (const pa of pc.actions || []) partnerActionById.set(pa.id, pa);
      for (const pr of pc.results || []) partnerResultById.set(pr.id, pr);
    }

    const newForward = emptyLinks();
    const newBackward = emptyLinks();
    let changed = false;

    // ---- Categories: link or match by name, create the missing ones ----------
    const usedPartnerCats = new Set();
    const usedSlugs = new Set(partnerCats.map((c) => c.slug).filter(Boolean));
    const catCreateOps = [];
    const catUpdateOps = [];
    const catPlan = [];

    for (const ac of actorCats) {
      let pc = null;
      const linkedId = catLink[ac.id];
      if (linkedId && partnerCatById.has(linkedId) && !usedPartnerCats.has(linkedId)) {
        pc = partnerCatById.get(linkedId);
      }
      if (!pc) {
        const key = normKey(ac.name);
        pc = partnerCats.find((c) => !usedPartnerCats.has(c.id) && normKey(c.name) === key) || null;
      }
      if (pc) usedPartnerCats.add(pc.id);

      const sortOrder = Number.isFinite(ac.sortOrder) ? ac.sortOrder : catPlan.length;
      if (pc) {
        const next = {
          name: ac.name,
          dotColor: ac.dotColor ?? "turquoise",
          sortOrder,
          fullWidth: ac.fullWidth === true,
        };
        if (
          pc.name !== next.name ||
          pc.dotColor !== next.dotColor ||
          pc.sortOrder !== next.sortOrder ||
          pc.fullWidth !== next.fullWidth
        ) {
          catUpdateOps.push(prisma.category.update({ where: { id: pc.id }, data: next }));
          changed = true;
        }
        catPlan.push({ ac, pc, pcId: pc.id });
      } else {
        const id = randomUUID();
        catCreateOps.push(
          prisma.category.create({
            data: {
              id,
              userId: partner.id,
              name: ac.name,
              slug: uniqueSlug(ac.slug, usedSlugs),
              dotColor: ac.dotColor ?? "turquoise",
              sortOrder,
              fullWidth: ac.fullWidth === true,
            },
          })
        );
        changed = true;
        catPlan.push({ ac, pc: null, pcId: id });
      }
      newForward.categories[ac.id] = catPlan[catPlan.length - 1].pcId;
      newBackward.categories[catPlan[catPlan.length - 1].pcId] = ac.id;
    }

    const catDeleteIds = partnerCats.filter((c) => !usedPartnerCats.has(c.id)).map((c) => c.id);
    if (catDeleteIds.length) changed = true;
    const survivingPartnerCatIds = new Set(usedPartnerCats);

    // ---- Actions --------------------------------------------------------------
    const actionOps = [];
    const usedPartnerActions = new Set();
    for (const entry of catPlan) {
      const { ac, pc, pcId } = entry;
      const pool = pc ? partnerActionsByCat.get(pc.id) || [] : [];
      const aaList = ac.actions || [];
      for (let i = 0; i < aaList.length; i++) {
        const aa = aaList[i];
        const sortOrder = Number.isFinite(aa.sortOrder) ? aa.sortOrder : i;
        let pa = null;
        const linkedId = actionLink[aa.id];
        if (linkedId && partnerActionById.has(linkedId) && !usedPartnerActions.has(linkedId)) {
          pa = partnerActionById.get(linkedId);
        }
        if (!pa) {
          const key = normKey(aa.label);
          pa = pool.find((x) => !usedPartnerActions.has(x.id) && normKey(x.label) === key) || null;
        }
        if (pa) {
          usedPartnerActions.add(pa.id);
          const next = actionFields(aa);
          if (actionDiffers(pa, next, pcId, sortOrder)) {
            actionOps.push(
              prisma.action.update({ where: { id: pa.id }, data: { ...next, categoryId: pcId, sortOrder } })
            );
            changed = true;
          }
          newForward.actions[aa.id] = pa.id;
          newBackward.actions[pa.id] = aa.id;
        } else {
          const id = randomUUID();
          actionOps.push(
            prisma.action.create({
              data: { id, categoryId: pcId, ...actionFields(aa), current: 0, lastResetAt: null, sortOrder },
            })
          );
          changed = true;
          newForward.actions[aa.id] = id;
          newBackward.actions[id] = aa.id;
        }
      }
    }
    const actionDeleteIds = [];
    for (const pa of partnerActionById.values()) {
      if (!usedPartnerActions.has(pa.id) && survivingPartnerCatIds.has(pa.categoryId)) {
        actionDeleteIds.push(pa.id);
      }
    }
    if (actionDeleteIds.length) changed = true;

    // ---- Results --------------------------------------------------------------
    const resultOps = [];
    const usedPartnerResults = new Set();
    for (const entry of catPlan) {
      const { ac, pc, pcId } = entry;
      const pool = pc ? partnerResultsByCat.get(pc.id) || [] : [];
      const arList = ac.results || [];
      for (let i = 0; i < arList.length; i++) {
        const ar = arList[i];
        const sortOrder = Number.isFinite(ar.sortOrder) ? ar.sortOrder : i;
        let pr = null;
        const linkedId = resultLink[ar.id];
        if (linkedId && partnerResultById.has(linkedId) && !usedPartnerResults.has(linkedId)) {
          pr = partnerResultById.get(linkedId);
        }
        if (!pr) {
          const key = normKey(ar.label);
          pr = pool.find((x) => !usedPartnerResults.has(x.id) && normKey(x.label) === key) || null;
        }
        if (pr) {
          usedPartnerResults.add(pr.id);
          const next = resultFields(ar);
          if (resultDiffers(pr, next, pcId, sortOrder)) {
            resultOps.push(
              prisma.result.update({ where: { id: pr.id }, data: { ...next, categoryId: pcId, sortOrder } })
            );
            changed = true;
          }
          newForward.results[ar.id] = pr.id;
          newBackward.results[pr.id] = ar.id;
        } else {
          const id = randomUUID();
          resultOps.push(
            prisma.result.create({
              data: { id, categoryId: pcId, ...resultFields(ar), current: 0, sortOrder },
            })
          );
          changed = true;
          newForward.results[ar.id] = id;
          newBackward.results[id] = ar.id;
        }
      }
    }
    const resultDeleteIds = [];
    for (const pr of partnerResultById.values()) {
      if (!usedPartnerResults.has(pr.id) && survivingPartnerCatIds.has(pr.categoryId)) {
        resultDeleteIds.push(pr.id);
      }
    }
    if (resultDeleteIds.length) changed = true;

    // ---- Reward links to deleted rows, then deletes ---------------------------
    const allPartnerCatIds = partnerCats.map((c) => c.id);
    const rewardOps = [];
    if (allPartnerCatIds.length && actionDeleteIds.length) {
      rewardOps.push(
        prisma.reward.updateMany({
          where: { categoryId: { in: allPartnerCatIds }, linkedActionId: { in: actionDeleteIds } },
          data: { linkedActionId: null },
        })
      );
    }
    if (allPartnerCatIds.length && resultDeleteIds.length) {
      rewardOps.push(
        prisma.reward.updateMany({
          where: { categoryId: { in: allPartnerCatIds }, linkedResultId: { in: resultDeleteIds } },
          data: { linkedResultId: null },
        })
      );
    }
    const actionDeleteOps = actionDeleteIds.length
      ? [prisma.action.deleteMany({ where: { id: { in: actionDeleteIds } } })]
      : [];
    const resultDeleteOps = resultDeleteIds.length
      ? [prisma.result.deleteMany({ where: { id: { in: resultDeleteIds } } })]
      : [];
    const catDeleteOps = catDeleteIds.length
      ? [prisma.category.deleteMany({ where: { id: { in: catDeleteIds } } })]
      : [];

    const linksDirty =
      !act.links ||
      !partnerAct.links ||
      act.setupRev == null ||
      partnerAct.setupRev == null ||
      !sameLinks(oldForward, newForward) ||
      !sameLinks(oldBackward, newBackward);
    if (linksDirty) changed = true;
    if (!changed) return false;

    const nextRev = Math.max(Number(act.setupRev) || 0, Number(partnerAct.setupRev) || 0) + 1;

    stage = "transaction";
    await prisma.$transaction([
      ...catCreateOps,
      ...catUpdateOps,
      ...actionOps,
      ...resultOps,
      ...rewardOps,
      ...actionDeleteOps,
      ...resultDeleteOps,
      ...catDeleteOps,
      prisma.user.update({
        where: { id: actor.id },
        data: {
          settings: withChallenge(actor.settings, {
            ...actorCh,
            active: { ...act, links: newForward, setupRev: nextRev },
          }),
        },
      }),
      prisma.user.update({
        where: { id: partner.id },
        data: {
          settings: withChallenge(partner.settings, {
            ...partnerCh,
            active: { ...partnerAct, links: newBackward, setupRev: nextRev },
          }),
        },
      }),
    ]);
    return true;
  } catch (err) {
    // TEMP DIAGNOSTIC: surface the swallowed error to the client.
    console.error("[challengeSync]", stage, err);
    const e = new Error(`SYNCERR[${stage}]: ${err && err.message ? err.message : String(err)} | meta=${JSON.stringify(err && err.meta ? err.meta : null)} | code=${err && err.code}`);
    e.status = 400;
    throw e;
  }
}

/** Recompute the actor's dashboard/log, then push any structure change. */
export async function recomputeAndSync(userId, ...args) {
  const dashboard = await recomputeAndLog(userId, ...args);
  await syncChallengeStructure(userId);
  return dashboard;
}
