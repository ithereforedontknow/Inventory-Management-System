const express = require("express");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const pool = require("../db/pool");
const config = require("../config");
const { requireAuth } = require("../Middleware/auth");
const { requireRole } = require("../Middleware/requireRole");
const { auditLog } = require("../helpers/auditHelper");

const router = express.Router();
router.use(requireAuth);
router.use(requireRole("admin"));

const BACKUP_DIR = path.join(__dirname, "../backups");
const BACKUP_FILE_RE = /^backup_[\w-]+\.json\.enc$/;

const TABLES = [
  "users",
  "inventory_items",
  "transactions",
  "purchase_details",
  "audit_log",
];

async function ensureBackupDir() {
  await fs.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
  await fs.chmod(BACKUP_DIR, 0o700).catch(() => {});
}

function encryptBackup(dump) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", config.BACKUP_KEY, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(dump), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decryptBackup(payload) {
  if (payload.length < 28) throw new Error("Invalid backup file");
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", config.BACKUP_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// GET /api/backup — list all backups
router.get("/", async (req, res, next) => {
  try {
    await ensureBackupDir();
    const entries = await fs.readdir(BACKUP_DIR);
    const files = await Promise.all(
      entries
        .filter((f) => BACKUP_FILE_RE.test(f))
        .map(async (f) => {
          const stat = await fs.stat(path.join(BACKUP_DIR, f));
          return {
            filename: f,
            size_bytes: stat.size,
            created_at: stat.birthtime,
          };
        }),
    );

    files.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    res.json({ data: files });
  } catch (err) {
    next(err);
  }
});

// POST /api/backup — create a new encrypted backup
router.post("/", async (req, res, next) => {
  try {
    await ensureBackupDir();
    const dump = { created_at: new Date().toISOString(), tables: {} };

    for (const table of TABLES) {
      const [rows] = await pool.query(`SELECT * FROM \`${table}\``);
      dump.tables[table] = rows;
    }

    const filename = `backup_${new Date().toISOString().replace(/[:.]/g, "-")}.json.enc`;
    const filepath = path.join(BACKUP_DIR, filename);
    const tmpPath = path.join(BACKUP_DIR, `.${filename}.tmp`);

    await fs.writeFile(tmpPath, encryptBackup(dump), { mode: 0o600 });
    await fs.rename(tmpPath, filepath);

    await auditLog(pool, req.user, "BACKUP", "backup", null, `Backup created: ${filename}`);
    res.json({ message: "Backup created", filename });
  } catch (err) {
    next(err);
  }
});

// GET /api/backup/:filename — authenticated, decrypted download
router.get("/:filename", async (req, res, next) => {
  try {
    const filename = path.basename(req.params.filename);
    if (!BACKUP_FILE_RE.test(filename)) {
      return res.status(400).json({ error: "Invalid filename" });
    }
    const filepath = path.join(BACKUP_DIR, filename);

    let encrypted;
    try {
      encrypted = await fs.readFile(filepath);
    } catch (err) {
      if (err.code === "ENOENT") {
        return res.status(404).json({ error: "Backup not found" });
      }
      throw err;
    }

    const decrypted = decryptBackup(encrypted);
    await auditLog(pool, req.user, "BACKUP", "backup", null, `Backup downloaded: ${filename}`);

    const downloadName = filename.replace(/\.enc$/, "");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);
    res.setHeader("Content-Type", "application/json");
    return res.send(decrypted);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/backup/:filename
router.delete("/:filename", async (req, res, next) => {
  try {
    const filename = path.basename(req.params.filename);
    if (!BACKUP_FILE_RE.test(filename)) {
      return res.status(400).json({ error: "Invalid filename" });
    }
    const filepath = path.join(BACKUP_DIR, filename);

    try {
      await fs.unlink(filepath);
    } catch (err) {
      if (err.code === "ENOENT") {
        return res.status(404).json({ error: "Backup not found" });
      }
      throw err;
    }

    await auditLog(pool, req.user, "BACKUP", "backup", null, `Backup deleted: ${filename}`);
    return res.json({ message: "Backup deleted" });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
