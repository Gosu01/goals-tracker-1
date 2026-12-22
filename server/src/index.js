import "dotenv/config";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";

import authRoutes from "./routes/auth.js";
import dashboardRoutes from "./routes/dashboard.js";
import categoryRoutes from "./routes/categories.js";
import actionRoutes from "./routes/actions.js";
import resultRoutes from "./routes/results.js";
import rewardRoutes from "./routes/rewards.js";
import progressRoutes from "./routes/progress.js";
import snapshotRoutes from "./routes/snapshots.js";
import syncRoutes from "./routes/sync.js";
import planRoutes from "./routes/plan.js";
import notesRoutes from "./routes/notes.js";
import pomodoroRoutes from "./routes/pomodoro.js";
import leaderboardRoutes from "./routes/leaderboard.js";
import challengeRoutes from "./routes/challenges.js";

const app = express();
const PORT = process.env.PORT || 4000;

app.use(helmet());
// Several front ends can legitimately talk to this API: the local Vite dev
// server, and the GitHub Pages build. A single origin string silently broke
// whichever one was not listed, so accept a comma-separated list and match it
// exactly. Origins are matched against the full header value rather than
// substring-tested, so a hostile host cannot ride in on a shared prefix.
const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error(`Origin not allowed: ${origin}`));
    },
    credentials: true,
    // Cache the CORS preflight: without maxAge every request paid an extra
    // OPTIONS round-trip before the real one.
    maxAge: 86400,
  })
);
app.use(express.json());
app.use(cookieParser());

// Traffic arrives through the Cloudflare quick tunnel, so the client address is
// in X-Forwarded-For. Without this Express ignores it, express-rate-limit
// throws ERR_ERL_UNEXPECTED_X_FORWARDED_FOR, and every visitor shares one
// 5-attempts bucket — one person mistyping their password could lock out
// everybody for 15 minutes.
app.set("trust proxy", 1);

// Guards against password guessing, so it must only count FAILED attempts.
// Counting successes as well meant that logging in, logging out and logging
// back in — or simply retrying because the app had not finished loading — ate
// the whole budget and locked the real user out of their own account.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Too many attempts. Try again later." },
});

app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);

app.use("/api/auth", authRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/categories", actionRoutes); // POST /:catId/actions
app.use("/api/categories", resultRoutes); // POST /:catId/results
app.use("/api/categories", rewardRoutes); // POST /:catId/rewards
app.use("/api/actions", actionRoutes);
app.use("/api/results", resultRoutes);
app.use("/api/rewards", rewardRoutes);
app.use("/api/progress", progressRoutes);
app.use("/api/snapshots", snapshotRoutes);
app.use("/api/sync", syncRoutes);
app.use("/api/plan", planRoutes);
app.use("/api/notes", notesRoutes);
app.use("/api/pomodoro", pomodoroRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/challenges", challengeRoutes);

app.get("/api/health", (_req, res) => res.json({ ok: true, features: ["challenges"] }));

// Serve the built frontend (same origin) when present: the build output lives
// in ../dist relative to server/ in the monorepo. This lets Render host the
// app and API on one origin so auth cookies work without cross-site friction.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.resolve(__dirname, "../../dist");
if (fs.existsSync(distPath)) {
  const clientBuild = express.static(distPath);
  app.use(clientBuild);
  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    // The callback parameter is the request object — the old `_req` name with a
    // bare `req` in the body threw "req is not defined" on every non-API GET
    // and took the SPA fallback down with it.
    const file = path.join(distPath, req.path);
    if (req.path !== "/" && fs.existsSync(file) && fs.statSync(file).isFile()) {
      return next();
    }
    res.sendFile(path.join(distPath, "index.html"));
  });
}

// 404
app.use((req, res) => {
  res.status(404).json({ error: `Not found: ${req.method} ${req.path}` });
});

// Central error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || (err.code === "P2025" ? 404 : 500);
  const message = err.status ? err.message : "Internal server error";
  const body = { error: message };
  if (err.currentSum !== undefined) body.currentSum = err.currentSum;
  if (status === 500) console.error(err);
  res.status(status).json(body);
});

// Vercel's serverless runtime imports the Express app directly, so only bind
// a port when the file is run as a standalone Node process.
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Paceline API listening on http://localhost:${PORT}`);
  });
}

export default app;
