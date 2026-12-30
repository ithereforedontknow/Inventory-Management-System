const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const config = require("./config");
const pool = require("./db/pool");
const seed = require("./db/seed");

const app = express();
const PORT = config.PORT;

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || config.ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));

// Reject cross-origin state-changing requests when cookie authentication is used.
app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (origin && !config.ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: "Invalid request origin" });
  }
  return next();
});

app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many requests. Please slow down." },
  }),
);

app.use(
  "/api/auth/login",
  rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: "Too many login attempts. Try again later." },
  }),
);

// ── Routes ────────────────────────────────────────────────────────
app.use("/api/auth", require("./routes/auth"));
app.use("/api/inventory", require("./routes/inventory"));
app.use("/api/transactions", require("./routes/transactions"));
app.use("/api/dashboard", require("./routes/dashboard"));
app.use("/api/export", require("./routes/export"));
app.use("/api/audit-log", require("./routes/auditLog"));
app.use("/api/backup", require("./routes/backup"));
app.use("/api/users", require("./routes/users"));
app.use("/api/system-info", require("./routes/systemInfo"));

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    return res.json({ status: "ok", timestamp: new Date().toISOString() });
  } catch {
    return res.status(503).json({ status: "unhealthy" });
  }
});

// 404
app.use((req, res) => res.status(404).json({ error: "Not Found" }));

// Error handler
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body" });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body too large" });
  }
  console.error("Unhandled error:", err);
  return res.status(500).json({ error: "Internal server error" });
});

// ── Start ─────────────────────────────────────────────────────────
let server;

async function start() {
  console.log("Running database migrations and seed...");
  await seed();

  server = app.listen(PORT, () => {
    console.log(`StockPilot backend running on port ${PORT}`);
  });
}

async function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  const timer = setTimeout(() => process.exit(1), 10_000);
  timer.unref();

  if (server) {
    server.close(async () => {
      try {
        await pool.end();
        process.exit(0);
      } catch (err) {
        console.error("Shutdown error:", err);
        process.exit(1);
      }
    });
  } else {
    await pool.end().catch(() => {});
    process.exit(0);
  }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

start().catch((err) => {
  console.error("Startup failed:", err);
  process.exit(1);
});
