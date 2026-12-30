const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const pool = require("../db/pool");
const config = require("../config");
const { signToken, requireAuth, TOKEN_COOKIE } = require("../Middleware/auth");
const { auditLog } = require("../helpers/auditHelper");
const { passwordSchema, safeParseWithResponse } = require("../validation");

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 12);

function setSessionCookie(res, token) {
  res.cookie(TOKEN_COOKIE, token, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: "strict",
    maxAge: config.JWT_EXPIRY_HOURS * 60 * 60 * 1000,
    path: "/",
  });
}

function clearSessionCookie(res) {
  res.clearCookie(TOKEN_COOKIE, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: "strict",
    path: "/",
  });
}

// POST /api/auth/login
router.post("/login", async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      !username.trim() ||
      !password
    ) {
      return res
        .status(400)
        .json({ error: "Username and password are required" });
    }

    const cleanUsername = username.trim();
    if (
      cleanUsername.length > 50 ||
      Buffer.byteLength(password, "utf8") > 72
    ) {
      return res.status(400).json({ error: "Invalid username or password" });
    }
    const [rows] = await pool.execute(
      "SELECT * FROM users WHERE username = ? AND is_active = 1",
      [cleanUsername],
    );
    const user = rows[0];

    const passwordMatches = await bcrypt.compare(
      password,
      user?.password_hash ?? DUMMY_HASH,
    );

    if (!user || !passwordMatches) {
      await auditLog(
        pool,
        { id: null, username: cleanUsername },
        "LOGIN",
        "auth",
        null,
        `Login failed: ${cleanUsername}`,
      ).catch((err) => console.error("Audit log error:", err));
      return res.status(401).json({ error: "Invalid username or password" });
    }

    await pool.execute("UPDATE users SET last_login = NOW() WHERE id = ?", [
      user.id,
    ]);

    const token = signToken({
      id: user.id,
      username: user.username,
      role: user.role,
      tv: user.token_version,
    });

    setSessionCookie(res, token);
    await auditLog(
      pool,
      { id: user.id, username: user.username },
      "LOGIN",
      "auth",
      user.id,
      `Login success: ${user.username}`,
    ).catch((err) => console.error("Audit log error:", err));

    return res.json({
      user: { id: user.id, username: user.username, role: user.role },
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/logout
router.post("/logout", (req, res) => {
  clearSessionCookie(res);
  res.json({ message: "Logged out" });
});

// GET /api/auth/me
router.get("/me", requireAuth, (req, res) => {
  res.json(req.user);
});

// POST /api/auth/change-password
router.post("/change-password", requireAuth, async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body || {};
    if (
      typeof current_password !== "string" ||
      typeof new_password !== "string" ||
      !current_password ||
      !new_password
    ) {
      return res
        .status(400)
        .json({ error: "Both current and new password are required" });
    }

    const parsedPassword = safeParseWithResponse(passwordSchema, new_password);
    if (!parsedPassword.ok) {
      return res.status(422).json({ errors: { new_password: parsedPassword.errors } });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute(
        "SELECT * FROM users WHERE id = ? FOR UPDATE",
        [req.user.id],
      );
      const user = rows[0];

      if (
        !user ||
        !(await bcrypt.compare(current_password, user.password_hash))
      ) {
        await conn.rollback();
        return res.status(401).json({ error: "Current password is incorrect" });
      }

      const hash = await bcrypt.hash(new_password, 12);
      await conn.execute(
        `UPDATE users
         SET password_hash = ?, token_version = token_version + 1
         WHERE id = ?`,
        [hash, req.user.id],
      );
      await auditLog(
        conn,
        req.user,
        "UPDATE",
        "auth",
        req.user.id,
        `Password changed: ${req.user.username}`,
      );
      await conn.commit();
      clearSessionCookie(res);

      return res.json({
        message: "Password updated. Please sign in again.",
      });
    } catch (err) {
      await conn.rollback().catch(() => {});
      return next(err);
    } finally {
      conn.release();
    }
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
