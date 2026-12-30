const jwt = require("jsonwebtoken");
const pool = require("../db/pool");
const config = require("../config");

const TOKEN_COOKIE = "sp_session";
const TOKEN_OPTIONS = {
  algorithm: "HS256",
  issuer: "stockpilot",
  audience: "stockpilot-web",
};

function signToken(payload) {
  return jwt.sign(payload, config.JWT_SECRET, {
    ...TOKEN_OPTIONS,
    expiresIn: `${config.JWT_EXPIRY_HOURS}h`,
  });
}

function extractToken(req) {
  if (req.cookies?.[TOKEN_COOKIE]) return req.cookies[TOKEN_COOKIE];
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7);
  return null;
}

async function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  let claims;
  try {
    claims = jwt.verify(token, config.JWT_SECRET, TOKEN_OPTIONS);
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  try {
    const [[user]] = await pool.execute(
      `SELECT id, username, role, is_active, token_version
       FROM users WHERE id = ?`,
      [claims.id],
    );

    if (!user || !user.is_active || user.token_version !== claims.tv) {
      return res.status(401).json({ error: "Session is no longer valid" });
    }

    req.user = {
      id: user.id,
      username: user.username,
      role: user.role,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { signToken, requireAuth, TOKEN_COOKIE };
