const mysql = require("mysql2/promise");
const config = require("../config");

const pool = mysql.createPool({
  host: config.DB_HOST,
  port: config.DB_PORT,
  database: config.DB_NAME,
  user: config.DB_USER,
  password: config.DB_PASS,
  waitForConnections: true,
  connectionLimit: 10,
  connectTimeout: 10_000,
  // MySQL 8 uses caching_sha2_password. Prefer TLS (enabled by default);
  // only fall back to RSA public-key retrieval when TLS is explicitly off.
  ...(config.DB_SSL
    ? { ssl: { rejectUnauthorized: config.DB_SSL_VERIFY } }
    : { allowPublicKeyRetrieval: true }),
});

module.exports = pool;
