import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth, assertCategoryOwned, assertOwned } from "../middleware/auth.js";
import { recomputeAndLog } from "./dashboard.js";
import { recomputeAndSync } from "../lib/challengeSync.js";
import { ensureWeightsSum100 } from "../lib/weights.js";
import { cleanText, isWeight, isPositiveNumber, isNonNegativeNumber, assert, createHttpError } from "../validation/validate.js";

const router = Router();
router.use(requireAuth);

// Persist a drag-reorder of the actions inside one category.
//
// This router is mounted twice ("/api/categories" for the nested create route
// and "/api/actions" for the rest), so a bare "/reorder" would also answer on
// /api/categories/reorder. The client calls /api/actions/reorder, so reject the
// other mount rather than leave two live URLs for one write.
router.post("/reorder", async (req, res, next) => {
  if (req.baseUrl !== "/api/actions") return next("router");
  try {
    const { categoryId, actionIds } = req.body || {};
    if (!categoryId || typeof categoryId !== "string") {
      assert(false, 400, "categoryId is required");
    }
    const category = await assertCategoryOwned(categoryId, req.user.id);
    const ids = Array.isArray(actionIds) ? actionIds.filter((x) => typeof x === "string") : [];
    if (ids.length === 0) assert(false, 400, "actionIds must be a non-empty array");

    // Only rows in this category may be renumbered, and only the ones sent, so
    // a stale client cannot reorder another category's actions by id.
    const owned = await prisma.action.findMany({
      where: { categoryId: category.id },
      select: { id: true },
    });
    const ownedSet = new Set(owned.map((a) => a.id));
    const toSet = ids.filter((id) => ownedSet.has(id));

    await prisma.$transaction(
      toSet.map((id, i) => prisma.action.update({ where: { id }, data: { sortOrder: i } })),
    );
    const dashboard = await recomputeAndSync(req.user.id);
    return res.json({ ok: true, dashboard });
  } catch (err) {
    next(err);
  }
});

router.post("/:catId/actions", async (req, res, next) => {
  try {
    const category = await assertCategoryOwned(req.params.catId, req.user.id);

    const label = cleanText(req.body.label, 100);
    const weight = req.body.weight;
    const target = req.body.target;
    assert(label, 400, "Action label is required");
    assert(isWeight(weight), 400, "Action weight must be an integer 0-100");
    assert(isPositiveNumber(target), 400, "Action target must be a positive number");

    const current = isNonNegativeNumber(req.body.current) ? req.body.current : 0;
    const unit = cleanText(req.body.unit, 50) || null;
    const incrementBy = isPositiveNumber(req.body.incrementBy) ? req.body.incrementBy : 1;
    const resetType = ["none", "daily", "weekly", "monthly", "yearly"].includes(req.body.resetType)
      ? req.body.resetType
      : "monthly";
    const actionType = ["check", "amount", "count"].includes(req.body.actionType) ? req.body.actionType : "count";

    // Same convention as categories/notes: the client mints the id so later
    // edits by that id keep hitting the real row. A retry of a create that
    // already landed returns the existing row instead of duplicating it.
    const id = typeof req.body.id === "string" && req.body.id && req.body.id.length <= 100 ? req.body.id : null;
    if (id) {
      const existing = await prisma.action.findUnique({ where: { id } });
      if (existing) {
        if (existing.categoryId !== category.id) throw createHttpError(409, "Action id already in use");
        await ensureWeightsSum100(category.id, { autoNormalize: req.body.autoNormalize === true });
        const dashboard = await recomputeAndSync(req.user.id);
        return res.status(201).json({ action: existing, dashboard });
      }
    }

    const max = await prisma.action.aggregate({
      where: { categoryId: category.id },
      _max: { sortOrder: true },
    });
    const sortOrder = (max._max.sortOrder ?? -1) + 1;

    const action = await prisma.action.create({
      data: { ...(id ? { id } : {}), categoryId: category.id, label, weight, current, target, unit, incrementBy, resetType, actionType, sortOrder },
    });

    // Re-validate weights (allow autoNormalize to fix drift)
    const autoNormalize = req.body.autoNormalize === true;
    await ensureWeightsSum100(category.id, { autoNormalize });

    const dashboard = await recomputeAndSync(req.user.id);
    return res.status(201).json({ action, dashboard });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const action = await assertOwned("action", req.params.id, req.user.id);
    const data = {};
    let weightChanged = false;

    if (req.body.label !== undefined) {
      const label = cleanText(req.body.label, 100);
      assert(label, 400, "Action label cannot be empty");
      data.label = label;
    }
    if (req.body.weight !== undefined) {
      assert(isWeight(req.body.weight), 400, "Action weight must be an integer 0-100");
      data.weight = req.body.weight;
      weightChanged = true;
    }
    if (req.body.current !== undefined) {
      assert(isNonNegativeNumber(req.body.current), 400, "current must be a non-negative number");
      // A monthly counter is month-to-date progress. Zeroing it by accident
      // silently destroyed a month of work, so it now takes an explicit
      // allowZeroed flag that only the deliberate month-rollover path sends.
      if (req.body.current === 0 && action.resetType === "monthly" && !req.body.allowZeroed) {
        assert(false, 400, "Refusing to zero a monthly counter. Pass allowZeroed to confirm.");
      }
      data.current = req.body.current;
    }
    if (req.body.target !== undefined) {
      assert(isPositiveNumber(req.body.target), 400, "target must be a positive number");
      data.target = req.body.target;
    }
    if (req.body.unit !== undefined) {
      data.unit = cleanText(req.body.unit, 50) || null;
    }
    if (req.body.incrementBy !== undefined) {
      assert(isPositiveNumber(req.body.incrementBy), 400, "incrementBy must be a positive number");
      data.incrementBy = req.body.incrementBy;
    }
    if (req.body.resetType !== undefined) {
      assert(["none", "daily", "weekly", "monthly", "yearly"].includes(req.body.resetType), 400, "resetType must be none|daily|weekly|monthly|yearly");
      data.resetType = req.body.resetType;
    }
    if (req.body.actionType !== undefined) {
      assert(["check", "amount", "count"].includes(req.body.actionType), 400, "actionType must be check|amount|count");
      data.actionType = req.body.actionType;
    }
    if (req.body.lastResetAt !== undefined) {
      data.lastResetAt = req.body.lastResetAt ? new Date(req.body.lastResetAt) : null;
    }
    if (req.body.sortOrder !== undefined) {
      assert(isNonNegativeNumber(req.body.sortOrder), 400, "sortOrder must be non-negative");
      data.sortOrder = req.body.sortOrder;
    }

    // Moving a goal to another category. The row keeps its id, so its logged
    // progress travels with it instead of being reset by a delete + create.
    if (req.body.categoryId !== undefined) {
      assert(typeof req.body.categoryId === "string" && req.body.categoryId, 400, "categoryId must be a string");
      if (req.body.categoryId !== action.categoryId) {
        await assertCategoryOwned(req.body.categoryId, req.user.id);
        const max = await prisma.action.aggregate({
          where: { categoryId: req.body.categoryId },
          _max: { sortOrder: true },
        });
        data.categoryId = req.body.categoryId;
        if (req.body.sortOrder === undefined) data.sortOrder = (max._max.sortOrder ?? -1) + 1;
      }
    }

    const updated = await prisma.action.update({ where: { id: action.id }, data });

    if (weightChanged) {
      const autoNormalize = req.body.autoNormalize === true;
      await ensureWeightsSum100(action.categoryId, { autoNormalize });
    }

    const structural = [
      "label",
      "weight",
      "target",
      "unit",
      "incrementBy",
      "resetType",
      "actionType",
      "sortOrder",
      "categoryId",
    ].some((key) => req.body[key] !== undefined);
    const dashboard = structural
      ? await recomputeAndSync(req.user.id)
      : await recomputeAndLog(req.user.id);
    return res.json({ action: updated, dashboard });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const action = await assertOwned("action", req.params.id, req.user.id);
    await prisma.action.delete({ where: { id: action.id } });
    const dashboard = await recomputeAndSync(req.user.id);
    return res.json({ ok: true, dashboard });
  } catch (err) {
    next(err);
  }
});

export default router;
