const express = require("express");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");
const { requireRole } = require("../Middleware/requireRole");
const {
  dateSchema,
  paginationSchema,
  safeParseWithResponse,
} = require("../validation");

const router = express.Router();
router.use(requireAuth);
router.use(requireRole("manager"));

const VALID_ACTIONS = ["CREATE", "UPDATE", "DELETE", "LOGIN", "EXPORT", "BACKUP"];
const VALID_ENTITIES = ["inventory", "transaction", "user", "auth", "backup", "export"];

// GET /api/audit-log
router.get("/", async (req, res, next) => {
  try {
    const parsedPage = safeParseWithResponse(paginationSchema, {
      page: req.query.page,
      limit: req.query.limit ?? 25,
    });
    if (!parsedPage.ok) return res.status(422).json({ errors: parsedPage.errors });

    const { page, limit } = parsedPage.data;
    const offset = (page - 1) * limit;

    const action = VALID_ACTIONS.includes(req.query.action) ? req.query.action : null;
    const entity = VALID_ENTITIES.includes(req.query.entity) ? req.query.entity : null;
    const userId = req.query.user_id ? Number.parseInt(req.query.user_id, 10) : null;
    const from = typeof req.query.date_from === "string" ? req.query.date_from : null;
    const to = typeof req.query.date_to === "string" ? req.query.date_to : null;

    if (
      (from && !dateSchema.safeParse(from).success) ||
      (to && !dateSchema.safeParse(to).success)
    ) {
      return res.status(422).json({ error: "Dates must be valid YYYY-MM-DD dates" });
    }

    const conditions = [];
    const params = [];

    if (action) {
      conditions.push("action = ?");
      params.push(action);
    }
    if (entity) {
      conditions.push("entity = ?");
      params.push(entity);
    }
    if (userId && Number.isInteger(userId) && userId > 0) {
      conditions.push("user_id = ?");
      params.push(userId);
    }
    if (from) {
      conditions.push("created_at >= ?");
      params.push(from);
    }
    if (to) {
      conditions.push("created_at < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(to);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM audit_log ${where}`,
      params,
    );

    const [rows] = await pool.query(
      `SELECT id, user_id, username, action, entity, entity_id, entity_label, changes, created_at
       FROM audit_log ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    res.json({
      data: rows,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
