const express = require("express");
const bcrypt = require("bcryptjs");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");
const { requireRole } = require("../Middleware/requireRole");
const { auditLog } = require("../helpers/auditHelper");
const {
  createUserSchema,
  idSchema,
  passwordSchema,
  roleSchema,
  safeParseWithResponse,
} = require("../validation");

const router = express.Router();
router.use(requireAuth);
router.use(requireRole("admin"));

// GET /api/users
router.get("/", async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      "SELECT id, username, role, is_active, last_login, created_at FROM users ORDER BY created_at ASC",
    );
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/users — create user
router.post("/", async (req, res, next) => {
  const parsed = safeParseWithResponse(createUserSchema, req.body);
  if (!parsed.ok) return res.status(422).json({ errors: parsed.errors });

  const { username, password, role } = parsed.data;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const hash = await bcrypt.hash(password, 12);
    const [result] = await conn.execute(
      "INSERT INTO users (username, password_hash, role, is_active) VALUES (?, ?, ?, 1)",
      [username, hash, role],
    );
    await auditLog(
      conn,
      req.user,
      "CREATE",
      "user",
      result.insertId,
      `User created: ${username} (role: ${role})`,
    );
    await conn.commit();
    return res.status(201).json({ id: result.insertId, message: "User created" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        errors: { username: ["Username already taken"] },
      });
    }
    return next(err);
  } finally {
    conn.release();
  }
});

// PATCH /api/users/:id/toggle — activate / deactivate
router.patch("/:id/toggle", async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid user ID" });
  const id = parsedId.data;

  if (id === req.user.id) {
    return res.status(400).json({ error: "You cannot deactivate your own account" });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[user]] = await conn.execute(
      "SELECT id, username, is_active FROM users WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!user) {
      await conn.rollback();
      return res.status(404).json({ error: "User not found" });
    }

    const newStatus = user.is_active ? 0 : 1;
    await conn.execute(
      "UPDATE users SET is_active = ?, token_version = token_version + 1 WHERE id = ?",
      [newStatus, id],
    );

    const action = newStatus ? "activated" : "deactivated";
    await auditLog(
      conn,
      req.user,
      "UPDATE",
      "user",
      id,
      `User ${action}: ${user.username}`,
    );
    await conn.commit();
    return res.json({ message: `User ${action}`, is_active: newStatus });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

// PATCH /api/users/:id/role — change role
router.patch("/:id/role", async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid user ID" });
  const id = parsedId.data;

  const parsedRole = roleSchema.safeParse(req.body?.role);
  if (!parsedRole.success) {
    return res.status(422).json({ errors: { role: ["Invalid role"] } });
  }
  const role = parsedRole.data;

  if (id === req.user.id) {
    return res.status(400).json({ error: "You cannot change your own role" });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[user]] = await conn.execute(
      "SELECT id, username, role FROM users WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!user) {
      await conn.rollback();
      return res.status(404).json({ error: "User not found" });
    }

    await conn.execute(
      "UPDATE users SET role = ?, token_version = token_version + 1 WHERE id = ?",
      [role, id],
    );
    await auditLog(
      conn,
      req.user,
      "UPDATE",
      "user",
      id,
      `Role changed for ${user.username}`,
      { role: [user.role, role] },
    );
    await conn.commit();
    return res.json({ message: "Role updated" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

// POST /api/users/:id/reset-password
router.post("/:id/reset-password", async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid user ID" });

  const parsedPassword = safeParseWithResponse(
    passwordSchema,
    req.body?.new_password,
  );
  if (!parsedPassword.ok) {
    return res.status(422).json({ errors: { new_password: parsedPassword.errors } });
  }

  const id = parsedId.data;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[user]] = await conn.execute(
      "SELECT id, username FROM users WHERE id = ? FOR UPDATE",
      [id],
    );
    if (!user) {
      await conn.rollback();
      return res.status(404).json({ error: "User not found" });
    }

    const hash = await bcrypt.hash(parsedPassword.data, 12);
    await conn.execute(
      "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
      [hash, id],
    );
    await auditLog(
      conn,
      req.user,
      "UPDATE",
      "user",
      id,
      `Password reset for user: ${user.username}`,
    );
    await conn.commit();
    return res.json({ message: "Password reset successfully" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
