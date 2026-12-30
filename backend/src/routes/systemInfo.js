const express = require("express");
const fs = require("node:fs/promises");
const path = require("node:path");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");
const { requireRole } = require("../Middleware/requireRole");

const router = express.Router();
router.use(requireAuth);
router.use(requireRole("admin"));

const BACKUP_DIR = path.join(__dirname, "../backups");
const BACKUP_FILE_RE = /^backup_[\w-]+\.json\.enc$/;

// GET /api/system-info
router.get("/", async (req, res, next) => {
  try {
    const [[{ inventory_count }]] = await pool.query(
      "SELECT COUNT(*) AS inventory_count FROM inventory_items WHERE deleted_at IS NULL",
    );
    const [[{ transaction_count }]] = await pool.query(
      "SELECT COUNT(*) AS transaction_count FROM transactions",
    );
    const [[{ user_count }]] = await pool.query(
      "SELECT COUNT(*) AS user_count FROM users",
    );
    const [[{ audit_count }]] = await pool.query(
      "SELECT COUNT(*) AS audit_count FROM audit_log",
    );

    let backup_count = 0;
    let last_backup = null;
    try {
      const files = (await fs.readdir(BACKUP_DIR))
        .filter((f) => BACKUP_FILE_RE.test(f));
      const stats = await Promise.all(
        files.map((f) => fs.stat(path.join(BACKUP_DIR, f))),
      );
      stats.sort((a, b) => b.birthtime - a.birthtime);
      backup_count = stats.length;
      last_backup = stats[0]?.birthtime || null;
    } catch {
      // backups directory may not exist yet
    }

    res.json({
      inventory_count,
      transaction_count,
      user_count,
      audit_count,
      backup_count,
      last_backup,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
