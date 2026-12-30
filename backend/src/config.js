function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

const JWT_SECRET = required("JWT_SECRET");
if (Buffer.byteLength(JWT_SECRET, "utf8") < 32) {
  throw new Error("JWT_SECRET must be at least 32 bytes");
}

const rawBackupKey = required("BACKUP_KEY_B64");
const BACKUP_KEY = Buffer.from(rawBackupKey, "base64");
if (BACKUP_KEY.length !== 32) {
  throw new Error("BACKUP_KEY_B64 must decode to exactly 32 bytes");
}

const ADMIN_PASSWORD = required("ADMIN_PASSWORD");
if (ADMIN_PASSWORD === "Admin1234" || ADMIN_PASSWORD.length < 12) {
  throw new Error("ADMIN_PASSWORD must be a non-default password of at least 12 characters");
}

const DB_PASS = required("DB_PASS");
const DB_SSL = process.env.DB_SSL !== "false";
const DB_SSL_VERIFY = process.env.DB_SSL_VERIFY === "true";

let port = 3306;
if (process.env.DB_PORT) {
  port = Number(process.env.DB_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("DB_PORT must be a valid port number");
  }
}

const jwtExpiryHours = Number(process.env.JWT_EXPIRY_HOURS || "8");
if (!Number.isFinite(jwtExpiryHours) || jwtExpiryHours <= 0 || jwtExpiryHours > 24 * 30) {
  throw new Error("JWT_EXPIRY_HOURS must be between 0 and 720");
}

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

if (ALLOWED_ORIGINS.length === 0) {
  throw new Error("ALLOWED_ORIGINS must contain at least one origin");
}
for (const origin of ALLOWED_ORIGINS) {
  try {
    const parsed = new URL(origin);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) {
      throw new Error("invalid origin");
    }
  } catch {
    throw new Error(`ALLOWED_ORIGINS contains an invalid origin: ${origin}`);
  }
}

const appPort = Number(process.env.PORT || "3001");
if (!Number.isInteger(appPort) || appPort < 1 || appPort > 65535) {
  throw new Error("PORT must be a valid port number");
}

module.exports = {
  ADMIN_PASSWORD,
  ALLOWED_ORIGINS,
  BACKUP_KEY,
  COOKIE_SECURE: process.env.COOKIE_SECURE !== "false",
  DB_HOST: process.env.DB_HOST || "db",
  DB_NAME: process.env.DB_NAME || "inventory_db",
  DB_PASS,
  DB_PORT: port,
  DB_SSL,
  DB_SSL_VERIFY,
  DB_USER: process.env.DB_USER || "inventory_user",
  JWT_EXPIRY_HOURS: jwtExpiryHours,
  JWT_SECRET,
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: appPort,
};
