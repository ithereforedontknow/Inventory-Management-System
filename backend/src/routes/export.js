const express = require("express");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");
const { auditLog } = require("../helpers/auditHelper");
const { dateSchema } = require("../validation");

const router = express.Router();
router.use(requireAuth);

function escapeCsvValue(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);

  // Neutralize spreadsheet formulas while preserving legitimate negative numbers.
  const isPlainNumber = /^-?\d+(?:\.\d+)?$/.test(text);
  if (typeof value === "string" && !isPlainNumber && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCSV(rows) {
  if (!rows.length) return "";
  const header = Object.keys(rows[0]).map(escapeCsvValue).join(",");
  const body = rows
    .map((row) => Object.values(row).map(escapeCsvValue).join(","))
    .join("\r\n");
  return `${header}\r\n${body}`;
}

// GET /api/export/inventory
router.get("/inventory", async (req, res, next) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
        i.name AS 'Item Name',
        i.count_beginning AS 'Beginning Count',
        i.lead_time AS 'Lead Time (days)',
        i.total_purchased AS 'Total Purchased',
        i.total_sold AS 'Total Sold',
        i.count_ending AS 'Ending Count',
        ROUND(i.max_sales, 2) AS 'Max Sales',
        ROUND(i.avg_daily_usage, 2) AS 'Avg Daily Usage',
        ROUND(i.safety_stock, 2) AS 'Safety Stock',
        ROUND(i.reorder_point, 2) AS 'Reorder Point'
      FROM inventory_stock_view i
      WHERE i.deleted_at IS NULL
      ORDER BY i.name
    `);

    await auditLog(pool, req.user, "EXPORT", "export", null, "Inventory CSV exported");

    const filename = `inventory_${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send("\uFEFF" + toCSV(rows));
  } catch (err) {
    next(err);
  }
});

// GET /api/export/transactions
router.get("/transactions", async (req, res, next) => {
  try {
    const conditions = [];
    const params = [];

    const from = typeof req.query.date_from === "string" ? req.query.date_from : null;
    const to = typeof req.query.date_to === "string" ? req.query.date_to : null;
    if (
      (from && !dateSchema.safeParse(from).success) ||
      (to && !dateSchema.safeParse(to).success)
    ) {
      return res.status(422).json({ error: "Dates must be valid YYYY-MM-DD dates" });
    }

    if (from) {
      conditions.push("t.date >= ?");
      params.push(from);
    }
    if (to) {
      conditions.push("t.date < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(to);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const [rows] = await pool.execute(
      `SELECT
         t.date AS 'Date',
         i.name AS 'Item',
         t.transaction_type AS 'Type',
         t.quantity AS 'Quantity',
         COALESCE(t.invoice_number, '') AS 'Invoice #',
         COALESCE(t.notes, '') AS 'Notes'
       FROM transactions t
       JOIN inventory_items i ON t.inventory_id = i.id
       ${where}
       ORDER BY t.date DESC, t.id DESC`,
      params,
    );

    await auditLog(pool, req.user, "EXPORT", "export", null, "Transactions CSV exported");

    const filename = `transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send("\uFEFF" + toCSV(rows));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
