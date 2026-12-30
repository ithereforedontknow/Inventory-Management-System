const express = require("express");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");
const { requireRole } = require("../Middleware/requireRole");
const { auditLog } = require("../helpers/auditHelper");
const {
  dateSchema,
  idSchema,
  paginationSchema,
  safeParseWithResponse,
  transactionSchema,
} = require("../validation");

const router = express.Router();
router.use(requireAuth);

const VALID_TYPES = ["Purchased", "Sold", "Adjustment"];

// GET — all roles
router.get("/", async (req, res, next) => {
  try {
    const parsedPage = safeParseWithResponse(paginationSchema, {
      page: req.query.page,
      limit: req.query.limit ?? 20,
    });
    if (!parsedPage.ok) return res.status(422).json({ errors: parsedPage.errors });

    const { page, limit } = parsedPage.data;
    const offset = (page - 1) * limit;
    const type = VALID_TYPES.includes(req.query.type) ? req.query.type : null;
    const invId = req.query.inventory_id
      ? Number.parseInt(req.query.inventory_id, 10)
      : null;
    const from = typeof req.query.date_from === "string" ? req.query.date_from : null;
    const to = typeof req.query.date_to === "string" ? req.query.date_to : null;
    const itemSearch =
      typeof req.query.item_search === "string" ? req.query.item_search.trim() : "";

    if (
      (from && !dateSchema.safeParse(from).success) ||
      (to && !dateSchema.safeParse(to).success)
    ) {
      return res.status(422).json({ error: "Dates must be valid YYYY-MM-DD dates" });
    }

    const conditions = [];
    const params = [];
    if (type) {
      conditions.push("t.transaction_type = ?");
      params.push(type);
    }
    if (invId && Number.isInteger(invId) && invId > 0) {
      conditions.push("t.inventory_id = ?");
      params.push(invId);
    }
    if (from) {
      conditions.push("t.date >= ?");
      params.push(from);
    }
    if (to) {
      conditions.push("t.date < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(to);
    }
    if (itemSearch) {
      conditions.push("i.name LIKE ?");
      params.push(`%${itemSearch}%`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const [countResult] = await pool.query(
      `SELECT COUNT(*) AS total FROM transactions t
       JOIN inventory_items i ON t.inventory_id = i.id ${whereClause}`,
      params,
    );
    const total = countResult[0].total;

    const [rows] = await pool.query(
      `SELECT t.id, t.date, t.inventory_id, i.name AS item_name, t.transaction_type, t.quantity,
              pd.supplier_name, t.invoice_number, t.notes
       FROM transactions t
       JOIN inventory_items i ON t.inventory_id = i.id
       LEFT JOIN purchase_details pd ON t.id = pd.transaction_id
       ${whereClause}
       ORDER BY t.date DESC, t.id DESC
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
    if (!parsedId.success) return res.status(400).json({ error: "Invalid transaction ID" });

    const [rows] = await pool.query(
      `SELECT t.id, t.date, t.inventory_id, i.name AS item_name, t.transaction_type, t.quantity,
              pd.supplier_name, t.invoice_number, t.notes
       FROM transactions t
       JOIN inventory_items i ON t.inventory_id = i.id
       LEFT JOIN purchase_details pd ON t.id = pd.transaction_id
       WHERE t.id = ?`,
      [parsedId.data],
    );
    if (!rows[0]) return res.status(404).json({ error: "Transaction not found" });
    return res.json(rows[0]);
  } catch (err) {
    return next(err);
  }
});

// POST — manager and above
router.post("/", requireRole("manager"), async (req, res, next) => {
  const parsed = safeParseWithResponse(transactionSchema, req.body);
  if (!parsed.ok) return res.status(422).json({ errors: parsed.errors });

  const data = parsed.data;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [[item]] = await conn.execute(
      "SELECT id, name FROM inventory_items WHERE id = ? AND deleted_at IS NULL FOR SHARE",
      [data.inventory_id],
    );
    if (!item) {
      await conn.rollback();
      return res.status(422).json({
        errors: { inventory_id: ["Please select an existing inventory item"] },
      });
    }

    const [tResult] = await conn.execute(
      `INSERT INTO transactions
         (date, inventory_id, transaction_type, quantity, invoice_number, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        data.date,
        data.inventory_id,
        data.transaction_type,
        data.quantity,
        data.invoice_number || null,
        data.notes || null,
      ],
    );

    if (data.transaction_type === "Purchased") {
      await conn.execute(
        "INSERT INTO purchase_details (transaction_id, supplier_name) VALUES (?, ?)",
        [tResult.insertId, data.supplier_name],
      );
    }

    await auditLog(
      conn,
      req.user,
      "CREATE",
      "transaction",
      tResult.insertId,
      `${data.transaction_type} ${data.quantity} × ${item.name}`,
    );
    await conn.commit();

    return res
      .status(201)
      .json({ id: tResult.insertId, message: "Transaction created" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

// PUT — manager and above
router.put("/:id", requireRole("manager"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid transaction ID" });

  const parsed = safeParseWithResponse(transactionSchema, req.body);
  if (!parsed.ok) return res.status(422).json({ errors: parsed.errors });

  const data = parsed.data;
  const transId = parsedId.data;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.execute(
      `SELECT t.*, i.name AS item_name
       FROM transactions t
       JOIN inventory_items i ON t.inventory_id = i.id
       WHERE t.id = ? FOR UPDATE`,
      [transId],
    );
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: "Transaction not found" });
    }

    const [[newItem]] = await conn.execute(
      "SELECT id, name FROM inventory_items WHERE id = ? AND deleted_at IS NULL FOR SHARE",
      [data.inventory_id],
    );
    if (!newItem) {
      await conn.rollback();
      return res.status(422).json({
        errors: { inventory_id: ["Please select an existing inventory item"] },
      });
    }

    await conn.execute(
      `UPDATE transactions
       SET date = ?, inventory_id = ?, transaction_type = ?, quantity = ?,
           invoice_number = ?, notes = ?
       WHERE id = ?`,
      [
        data.date,
        data.inventory_id,
        data.transaction_type,
        data.quantity,
        data.invoice_number || null,
        data.notes || null,
        transId,
      ],
    );

    if (data.transaction_type === "Purchased") {
      await conn.execute(
        `INSERT INTO purchase_details (transaction_id, supplier_name)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE supplier_name = ?`,
        [transId, data.supplier_name, data.supplier_name],
      );
    } else {
      await conn.execute(
        "DELETE FROM purchase_details WHERE transaction_id = ?",
        [transId],
      );
    }

    const changes = {};
    if (existing.transaction_type !== data.transaction_type) {
      changes.type = [existing.transaction_type, data.transaction_type];
    }
    if (existing.quantity !== data.quantity) {
      changes.quantity = [existing.quantity, data.quantity];
    }
    if (existing.inventory_id !== data.inventory_id) {
      changes.inventory = [existing.item_name, newItem.name];
    }
    const existingDateStr =
      existing.date instanceof Date
        ? existing.date.toISOString().slice(0, 10)
        : existing.date?.toString().slice(0, 10);
    if (existingDateStr !== data.date) changes.date = [existingDateStr, data.date];

    await auditLog(
      conn,
      req.user,
      "UPDATE",
      "transaction",
      transId,
      `${data.transaction_type} ${data.quantity} × ${newItem.name}`,
      Object.keys(changes).length ? changes : null,
    );
    await conn.commit();

    return res.json({ message: "Transaction updated" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

// DELETE — manager and above
router.delete("/:id", requireRole("manager"), async (req, res, next) => {
  const parsedId = idSchema.safeParse(req.params.id);
  if (!parsedId.success) return res.status(400).json({ error: "Invalid transaction ID" });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[existing]] = await conn.execute(
      `SELECT t.*, i.name AS item_name
       FROM transactions t
       JOIN inventory_items i ON t.inventory_id = i.id
       WHERE t.id = ? FOR UPDATE`,
      [parsedId.data],
    );
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: "Transaction not found" });
    }

    await conn.execute("DELETE FROM transactions WHERE id = ?", [parsedId.data]);
    await auditLog(
      conn,
      req.user,
      "DELETE",
      "transaction",
      existing.id,
      `${existing.transaction_type} ${existing.quantity} × ${existing.item_name}`,
    );
    await conn.commit();
    return res.json({ message: "Transaction deleted" });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
