import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth, assertCategoryOwned } from "../middleware/auth.js";
import { recomputeAndLog } from "./dashboard.js";
import { recomputeAndSync } from "../lib/challengeSync.js";
import { cleanText, isDotColor, assert, isNonNegativeNumber, createHttpError } from "../validation/validate.js";

const router = Router();
router.use(requireAuth);

router.post("/", async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 100);
    const dotColor = isDotColor(req.body.dotColor) ? req.body.dotColor : "turquoise";
    assert(name, 400, "Category name is required");

    // The client generates the id for a brand-new category so it can edit it
    // optimistically before the create lands. Accept that id: an edit targeting
    // the client uuid would otherwise 404 because the server minted its own,
    // and the whole category looked unsaved. The check makes a retry idempotent
    // instead of duplicating the row when the first response was lost.
    const id = typeof req.body.id === "string" && req.body.id && req.body.id.length <= 100 ? req.body.id : null;
    if (id) {
      const existing = await prisma.category.findUnique({ where: { id } });
      if (existing) {
        if (existing.userId !== req.user.id) throw createHttpError(409, "Category id already in use");
        const dashboard = await recomputeAndSync(req.user.id);
        return res.status(201).json({ category: existing, dashboard });
      }
    }

    const max = await prisma.category.aggregate({
      where: { userId: req.user.id },
      _max: { sortOrder: true },
    });
    const sortOrder = (max._max.sortOrder ?? -1) + 1;

    const category = await prisma.category.create({
      data: { ...(id ? { id } : {}), userId: req.user.id, name, dotColor, sortOrder },
    });

    const dashboard = await recomputeAndSync(req.user.id);
    return res.status(201).json({ category, dashboard });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const category = await assertCategoryOwned(req.params.id, req.user.id);
    const data = {};
    if (req.body.name !== undefined) {
      const name = cleanText(req.body.name, 100);
      assert(name, 400, "Category name cannot be empty");
      data.name = name;
    }
    if (req.body.dotColor !== undefined) {
      assert(isDotColor(req.body.dotColor), 400, `dotColor must be one of: turquoise, white, pink, purple, blue, orange, green, red, grey, black, yellow`);
      data.dotColor = req.body.dotColor;
    }
      if (req.body.expanded !== undefined) data.expanded = !!req.body.expanded;
      if (req.body.fullWidth !== undefined) data.fullWidth = !!req.body.fullWidth;
    if (req.body.sortOrder !== undefined) {
      assert(isNonNegativeNumber(req.body.sortOrder), 400, "sortOrder must be a non-negative number");
      data.sortOrder = req.body.sortOrder;
    }

    const updated = await prisma.category.update({ where: { id: category.id }, data });
    const structural = ["name", "dotColor", "fullWidth", "sortOrder"].some(
      (key) => req.body[key] !== undefined
    );
    const dashboard = structural
      ? await recomputeAndSync(req.user.id)
      : await recomputeAndLog(req.user.id);
    return res.json({ category: updated, dashboard });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const category = await assertCategoryOwned(req.params.id, req.user.id);
    await prisma.category.delete({ where: { id: category.id } });
    const dashboard = await recomputeAndSync(req.user.id);
    return res.json({ ok: true, dashboard });
  } catch (err) {
    next(err);
  }
});

router.post("/reorder", async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body.categoryIds) ? req.body.categoryIds : [];
    const owned = await prisma.category.findMany({
      where: { userId: req.user.id },
      select: { id: true },
    });
    const ownedSet = new Set(owned.map((c) => c.id));
    const toSet = ids.filter((id) => ownedSet.has(id));
    await prisma.$transaction(
      toSet.map((id, i) =>
        prisma.category.update({ where: { id }, data: { sortOrder: i } })
      )
    );
    const dashboard = await recomputeAndSync(req.user.id);
    return res.json({ ok: true, dashboard });
  } catch (err) {
    next(err);
  }
});

export default router;
