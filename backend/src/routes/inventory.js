const express = require("express");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");
const { requireRole } = require("../Middleware/requireRole");
const { auditLog } = require("../helpers/auditHelper");
const {
  idSchema,
  inventoryItemSchema,
  paginationSchema,
  safeParseWithResponse,
} = require("../validation");

const router = express.Router();
router.use(requireAuth);

const STATUS_CONDITIONS = {
  low: "i.count_ending >= 0 AND i.reorder_point > 0 AND i.count_ending < i.reorder_point",
  negative: "i.count_ending < 0",
  ok: "i.count_ending >= 0 AND (i.reorder_point <= 0 OR i.count_ending >= i.reorder_point)",
};

// GET — all roles
router.get("/", async (req, res, next) => {
  try {
    const parsedPage = safeParseWithResponse(paginationSchema, {
      page: req.query.page,
      limit: req.query.limit,
    });
    if (!parsedPage.ok) return res.status(422).json({ errors: parsedPage.errors });

    const { page, limit } = parsedPage.data;
    const offset = (page - 1) * limit;
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status =
      typeof req.query.status === "string" && STATUS_CONDITIONS[req.query.status]
        ? req.query.status
        : null;

    const conditions = ["i.deleted_at IS NULL"];
    const params = [];

    if (search) {
      conditions.push("i.name LIKE ?");
      params.push(`%${search}%`);
    }
    if (status) {
      conditions.push(`(${STATUS_CONDITIONS[status]})`);
    }

    const whereClause = `WHERE ${conditions.join(" AND ")}`;

    const [countResult] = await pool.query(
      `SELECT COUNT(*) AS total FROM inventory_stock_view i ${whereClause}`,
      params,
    );
    const total = countResult[0].total;

    const [rows] = await pool.query(
      `SELECT * FROM inventory_stock_view i
       ${whereClause}
       ORDER BY i.name ASC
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

router.get("/:id", async (req, res, next) => {
  try {
    const parsedId = idSchema.safeParse(req.params.id);
    if (!parsedId.success) return res.status(400).json({ error: "Invalid item ID" });

    const [rows] = await pool.query(
      "SELECT * FROM inventory_stock_view WHERE id = ? AND deleted_at IS NULL",
      [parsedId.data],
    );
    if (!rows[0]) return res.status(404).json({ error: "Item not found" });
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

// POST — manager and above can create
router.post("/", requireRole("manager"), async (req, res, next) => {
  const parsed = safeParseWithResponse(inventoryItemSchema, req.body);
  if (!parsed.ok) return res.status(422).json({ errors: parsed.errors });

  const { name, price, count_beginning, lead_time } = parsed.data;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute(
      "INSERT INTO inventory_items (name, price, count_beginning, lead_time) VALUES (?, ?, ?, ?)",
      [name, price, count_beginning, lead_time],
    );
    await auditLog(conn, req.user, "CREATE", "inventory", result.insertId, name);
    await conn.commit();
    return res.status(201).json({ id: result.insertId, message: "Item created" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        errors: { name: ["An item with this name already exists"] },
      });
    }
    return next(err);
  } finally {
    conn.release();
  }
});

// PUT — manager and above only
router.put("/:id", requireRole("manager"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid item ID" });

  const parsed = safeParseWithResponse(inventoryItemSchema, req.body);
  if (!parsed.ok) return res.status(422).json({ errors: parsed.errors });

  const id = parsedId.data;
  const { name, price, count_beginning, lead_time } = parsed.data;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const [[existing]] = await conn.execute(
      "SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL FOR UPDATE",
      [id],
    );
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: "Item not found" });
    }

    const [[dup]] = await conn.execute(
      "SELECT id FROM inventory_items WHERE name = ? AND id != ?",
      [name, id],
    );
    if (dup) {
      await conn.rollback();
      return res.status(409).json({
        errors: { name: ["An item with this name already exists"] },
      });
    }

    const changes = {};
    if (existing.name !== name) changes.name = [existing.name, name];
    if (parseFloat(existing.price) !== price) changes.price = [existing.price, price];
    if (existing.count_beginning !== count_beginning) {
      changes.count_beginning = [existing.count_beginning, count_beginning];
    }
    if (existing.lead_time !== lead_time) {
      changes.lead_time = [existing.lead_time, lead_time];
    }

    await conn.execute(
      "UPDATE inventory_items SET name = ?, price = ?, count_beginning = ?, lead_time = ? WHERE id = ?",
      [name, price, count_beginning, lead_time, id],
    );
    await auditLog(
      conn,
      req.user,
      "UPDATE",
      "inventory",
      id,
      name,
      Object.keys(changes).length ? changes : null,
    );
    await conn.commit();
    return res.json({ message: "Item updated" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        errors: { name: ["An item with this name already exists"] },
      });
    }
    return next(err);
  } finally {
    conn.release();
  }
});

// DELETE — manager and above only; soft-delete preserves transaction history
router.delete("/:id", requireRole("manager"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid item ID" });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[existing]] = await conn.execute(
      "SELECT id, name FROM inventory_items WHERE id = ? AND deleted_at IS NULL FOR UPDATE",
      [parsedId.data],
    );
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: "Item not found" });
    }

    await conn.execute(
      "UPDATE inventory_items SET deleted_at = NOW() WHERE id = ?",
      [parsedId.data],
    );
    await auditLog(conn, req.user, "DELETE", "inventory", existing.id, existing.name);
    await conn.commit();
    return res.json({ message: "Item archived" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
