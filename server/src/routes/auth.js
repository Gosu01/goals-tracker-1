import { Router } from "express";
import crypto from "crypto";
import { prisma } from "../lib/prisma.js";
import {
  hashPassword,
  verifyPassword,
  signAccessToken,
  issueRefreshToken,
  rotateRefreshToken,
  setRefreshCookie,
  clearRefreshCookie,
} from "../lib/auth.js";
import { requireAuth } from "../middleware/auth.js";
import { seedUserCategories } from "../seed/defaultCategories.js";
import { calculateDashboardState } from "../lib/calc.js";
import { challengePaceWindow, todayUtcKey } from "../lib/challenge.js";
import { loadDashboardForUser } from "./dashboard.js";
import { loadProgressLogs } from "./progress.js";
import { isConfigured as mailConfigured, sendPasswordReset } from "../lib/mailer.js";
import { BRAND } from "../lib/brand.js";
import {
  cleanText,
  isEmail,
  isStrongPassword,
  assert,
  createHttpError,
} from "../validation/validate.js";

const router = Router();

function serializeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    monthOffset: user.monthOffset,
    hideFromLeaderboard: !!user.hideFromLeaderboard,
  };
}

// Only these preference keys are stored. Anything else a client sends is
// dropped, so the JSON column cannot become a junk drawer.
const PREF_KEYS = [
  "emailReminders",
  "emailWeekly",
  "emailMonth",
  "authProvider",
  "country",
  "currency",
  "phone",
];

function pickPrefs(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const key of PREF_KEYS) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  return out;
}

function settingsBag(settings) {
  const bag = settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {};
  // Keep unknown keys (e.g. `challenge`) intact: this bag is written back on
  // every settings PATCH, so dropping them would silently erase feature state.
  return {
    ...bag,
    activity: Array.isArray(bag.activity) ? bag.activity : [],
    prefs: bag.prefs && typeof bag.prefs === "object" ? bag.prefs : {},
  };
}

router.post("/register", async (req, res, next) => {
  try {
    const email = cleanText(req.body.email, 100).toLowerCase();
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const name = cleanText(req.body.name, 100) || "User";

    assert(isEmail(email), 400, "Invalid email address");
    assert(isStrongPassword(password), 400, "Password must be ≥8 chars with uppercase, number, and symbol");

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw createHttpError(409, "Email already registered");

    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: { email, passwordHash, name },
    });

    await seedUserCategories(prisma, user.id);

    const accessToken = signAccessToken(user);
    const [{ token: refreshToken, expiresAt }, dashboard] = await Promise.all([
      issueRefreshToken(user.id),
      loadDashboardForUser(user.id),
    ]);
    setRefreshCookie(res, refreshToken, expiresAt);

    // The refresh token also travels in the body: when the app is served from a
    // different site than the API (GitHub Pages -> quick tunnel), the httpOnly
    // cookie is a third-party cookie and modern browsers drop it, which silently
    // broke session restore. The client persists this and sends it back.
    return res.status(201).json({
      accessToken,
      refreshToken,
      user: serializeUser(user),
      dashboard,
      progressLogs: [],
      isGuest: false,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const email = cleanText(req.body.email, 100).toLowerCase();
    const password = typeof req.body.password === "string" ? req.body.password : "";

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) throw createHttpError(401, "Invalid credentials");
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) throw createHttpError(401, "Invalid credentials");

    const accessToken = signAccessToken(user);
    // Everything the client needs to paint the signed-in dashboard in one
    // round-trip: refresh token, dashboard, and chart history in parallel.
    const [{ token: refreshToken, expiresAt }, dashboard, progressLogs] = await Promise.all([
      issueRefreshToken(user.id),
      loadDashboardForUser(user.id, new Date(), user.monthOffset || 0),
      loadProgressLogs(user.id),
    ]);
    setRefreshCookie(res, refreshToken, expiresAt);

    return res.json({
      accessToken,
      refreshToken,
      user: serializeUser(user),
      dashboard,
      progressLogs,
      isGuest: false,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/refresh", async (req, res, next) => {
  try {
    // Prefer the cookie when the browser keeps it; fall back to the token the
    // client persisted, which is the only path that works cross-site.
    const oldToken = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!oldToken) throw createHttpError(401, "No refresh token");
    const rotated = await rotateRefreshToken(oldToken);
    if (!rotated) throw createHttpError(401, "Invalid or expired refresh token");

    const { user, token, expiresAt, categories, progressLogs } = rotated;
    setRefreshCookie(res, token, expiresAt);
    const accessToken = signAccessToken(user);
    // rotateRefreshToken already fetched the categories and progress logs with
    // the token, so the refresh response needs no extra dashboard query.
    const monthOffset = user.monthOffset || 0;
    const challenge = monthOffset === 0 ? challengePaceWindow(user.settings, todayUtcKey()) : null;
    const dashboard = calculateDashboardState(categories || [], new Date(), monthOffset, challenge);

    return res.json({
      accessToken,
      refreshToken: token,
      user: serializeUser(user),
      dashboard,
      progressLogs: progressLogs || [],
      isGuest: false,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = cleanText(req.body.email, 100).toLowerCase();
    assert(isEmail(email), 400, "Invalid email address");

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      // Do not reveal whether the account exists.
      return res.json({ ok: true });
    }

    const raw = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await prisma.passwordResetToken.create({
      data: { tokenHash, userId: user.id, expiresAt },
    });

    const link = `${BRAND.siteUrl}/#/reset?token=${raw}`;
    let delivered = false;
    try {
      ({ delivered } = await sendPasswordReset({ to: user.email, name: user.name, link }));
    } catch (err) {
      // A mail failure must not reveal whether the address exists, and must not
      // break the request — log it and fall through to the dev fallback.
      console.error("[auth] reset email failed:", err.message);
    }

    if (delivered || mailConfigured()) {
      return res.json({ ok: true });
    }

    // No mail transport on this host: hand the link back so the flow is still
    // usable in development. It disappears the moment MAIL_WEBHOOK_URL is set.
    return res.json({ ok: true, resetToken: raw, devLink: link });
  } catch (err) {
    next(err);
  }
});

router.post("/reset-password", async (req, res, next) => {
  try {
    const raw = typeof req.body.token === "string" ? req.body.token.trim() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";

    assert(raw, 400, "Reset token is required");
    assert(isStrongPassword(password), 400, "Password must be ≥8 chars with uppercase, number, and symbol");

    const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    assert(record, 400, "Invalid or expired reset token");
    if (record.usedAt) throw createHttpError(400, "Reset token already used");
    if (record.expiresAt < new Date()) {
      await prisma.passwordResetToken.delete({ where: { id: record.id } });
      throw createHttpError(400, "Reset token expired");
    }

    const passwordHash = await hashPassword(password);
    await prisma.user.update({ where: { id: record.userId }, data: { passwordHash } });
    await prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
    // Invalidate all existing sessions for security.
    await prisma.refreshToken.deleteMany({ where: { userId: record.userId } });

    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", requireAuth, async (req, res, next) => {
  try {
    const oldToken = req.cookies?.refreshToken || req.body?.refreshToken;
    if (oldToken) {
      await prisma.refreshToken.deleteMany({ where: { token: oldToken, userId: req.user.id } });
    }
    clearRefreshCookie(res);
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/change-password", requireAuth, async (req, res, next) => {
  try {
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    if (!currentPassword || !newPassword) {
      throw createHttpError(400, "Enter your current password and a new one.");
    }
    if (!isStrongPassword(newPassword)) {
      throw createHttpError(
        400,
        "New password must be at least 8 characters and include an uppercase letter, a number and a symbol."
      );
    }

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) throw createHttpError(404, "User not found");
    // Always verify the current password: without this check, anyone holding a
    // stolen access token could take the account over permanently.
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw createHttpError(401, "Current password is incorrect.");
    }
    if (await verifyPassword(newPassword, user.passwordHash)) {
      throw createHttpError(400, "New password must be different from the current one.");
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword) },
    });
    // Changing the password invalidates every existing session, so anyone who
    // stole the old token cannot keep using it.
    await prisma.refreshToken.deleteMany({ where: { userId: user.id } });

    const accessToken = signAccessToken(user);
    const { token: refreshToken, expiresAt } = await issueRefreshToken(user.id);
    setRefreshCookie(res, refreshToken, expiresAt);
    return res.json({ ok: true, accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) throw createHttpError(404, "User not found");
    return res.json({ user: serializeUser(user), isGuest: false });
  } catch (err) {
    next(err);
  }
});

/* ── Preferences & activity (Paceline) ─────────────────────── */

router.get("/settings", requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) throw createHttpError(404, "User not found");
    const bag = settingsBag(user.settings);
    return res.json({
      settings: { ...bag, hideFromLeaderboard: !!user.hideFromLeaderboard },
      user: serializeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/settings", requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) throw createHttpError(404, "User not found");

    const current = settingsBag(user.settings);
    const nextBag = {
      ...current,
      activity: current.activity,
      prefs: current.prefs,
    };

    if (req.body.activity !== undefined) {
      assert(Array.isArray(req.body.activity), 400, "activity must be an array");
      nextBag.activity = req.body.activity
        .filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
        .slice(-120);
    }

    if (req.body.settings !== undefined) {
      assert(req.body.settings && typeof req.body.settings === "object", 400, "settings must be an object");
      nextBag.prefs = { ...current.prefs, ...pickPrefs(req.body.settings) };
    }

    const data = { settings: nextBag };
    if (req.body.hideFromLeaderboard !== undefined) {
      data.hideFromLeaderboard = !!req.body.hideFromLeaderboard;
    }

    const updated = await prisma.user.update({ where: { id: user.id }, data });
    return res.json({
      settings: { ...settingsBag(updated.settings), hideFromLeaderboard: !!updated.hideFromLeaderboard },
      user: serializeUser(updated),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Delete the account and everything hanging off it. Every relation on User
 * cascades, so removing the row removes categories, goals, logs, snapshots,
 * notes, plan items, reset tokens and refresh tokens in the same statement.
 */
router.delete("/account", requireAuth, async (req, res, next) => {
  try {
    await prisma.user.delete({ where: { id: req.user.id } });
    clearRefreshCookie(res);
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
