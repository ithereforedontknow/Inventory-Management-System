const express = require("express");
const pool = require("../db/pool");
const { requireAuth } = require("../Middleware/auth");

const router = express.Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
  try {
    const [
      [totalItemsRows],
      [lowStockRows],
      [totalPurchasedRows],
      [totalSoldRows],
      [stockValueRows],
      [lowStockItems],
      [recentTransactions],
      [monthlyStats],
    ] = await Promise.all([
      pool.execute(
        "SELECT COUNT(*) AS total_items FROM inventory_items WHERE deleted_at IS NULL",
      ),
      pool.execute(`
        SELECT COUNT(*) AS cnt
        FROM inventory_stock_view i
        WHERE i.deleted_at IS NULL
          AND i.reorder_point > 0
          AND i.count_ending < i.reorder_point
      `),
      pool.execute(
        "SELECT COALESCE(SUM(quantity), 0) AS total_purchased FROM transactions WHERE transaction_type = 'Purchased'",
      ),
      pool.execute(
        "SELECT COALESCE(SUM(quantity), 0) AS total_sold FROM transactions WHERE transaction_type = 'Sold'",
      ),
      pool.execute(`
        SELECT COALESCE(SUM(i.count_ending * i.price), 0) AS stock_value
        FROM inventory_stock_view i
        WHERE i.deleted_at IS NULL AND i.count_ending > 0
      `),
      pool.execute(`
        SELECT i.id, i.name, i.lead_time, i.count_ending, i.safety_stock, i.reorder_point
        FROM inventory_stock_view i
        WHERE i.deleted_at IS NULL
          AND i.reorder_point > 0
          AND i.count_ending < i.reorder_point
        ORDER BY i.count_ending ASC
        LIMIT 5
      `),
      pool.execute(`
        SELECT t.*, i.name AS inventory_name
        FROM transactions t
        JOIN inventory_items i ON t.inventory_id = i.id
        ORDER BY t.date DESC, t.id DESC
        LIMIT 10
      `),
      pool.execute(`
        SELECT DATE_FORMAT(date, '%Y-%m') AS month, transaction_type, SUM(quantity) AS total
        FROM transactions
        WHERE date >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
        GROUP BY month, transaction_type
        ORDER BY month ASC
      `),
    ]);

    res.json({
      total_items: totalItemsRows[0].total_items,
      low_stock_count: lowStockRows[0].cnt,
      total_purchased: totalPurchasedRows[0].total_purchased,
      total_sold: totalSoldRows[0].total_sold,
      stock_value: parseFloat(stockValueRows[0].stock_value) || 0,
      low_stock_items: lowStockItems,
      recent_transactions: recentTransactions,
      monthly_stats: monthlyStats,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
