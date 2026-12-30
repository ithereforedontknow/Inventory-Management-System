const pool = require("./pool");

async function columnExists(table, column) {
  const [rows] = await pool.query(
    `SELECT 1
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  return rows.length > 0;
}

async function ensureColumn(table, column, definition) {
  if (!(await columnExists(table, column))) {
    await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
  }
}

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      username      VARCHAR(50)  NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role          ENUM('admin','manager','viewer') NOT NULL DEFAULT 'viewer',
      is_active     TINYINT(1)   NOT NULL DEFAULT 1,
      token_version INT UNSIGNED NOT NULL DEFAULT 0,
      last_login    TIMESTAMP    NULL,
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory_items (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      name            VARCHAR(255) NOT NULL UNIQUE,
      price           DECIMAL(10,2) NOT NULL DEFAULT 0.00,
      count_beginning INT          NOT NULL DEFAULT 0,
      lead_time       INT          NOT NULL DEFAULT 3,
      deleted_at      TIMESTAMP    NULL,
      created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS transactions (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      date             DATETIME    NOT NULL,
      inventory_id     INT         NOT NULL,
      transaction_type ENUM('Purchased','Sold','Adjustment') NOT NULL,
      quantity         INT         NOT NULL DEFAULT 1,
      invoice_number   VARCHAR(100),
      notes            TEXT,
      created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_transactions_inventory
        FOREIGN KEY (inventory_id) REFERENCES inventory_items(id) ON DELETE RESTRICT,
      INDEX idx_tx_item_type_date (inventory_id, transaction_type, date),
      INDEX idx_tx_date (date)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS purchase_details (
      transaction_id INT PRIMARY KEY,
      supplier_name  VARCHAR(255) NOT NULL,
      CONSTRAINT fk_purchase_transaction
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id       INT NULL,
      username      VARCHAR(100) NOT NULL,
      action        ENUM('CREATE','UPDATE','DELETE','LOGIN','EXPORT','BACKUP') NOT NULL,
      entity        ENUM('inventory','transaction','user','auth','backup','export') NOT NULL,
      entity_id     INT NULL,
      entity_label  VARCHAR(512) NOT NULL,
      changes       JSON NULL,
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_audit_created (created_at, id),
      INDEX idx_audit_user (user_id, created_at),
      INDEX idx_audit_action (action, created_at),
      INDEX idx_audit_entity (entity, created_at)
    )
  `);

  // Upgrade databases created by the previous bootstrap logic.
  await ensureColumn("users", "token_version", "token_version INT UNSIGNED NOT NULL DEFAULT 0");
  await ensureColumn("inventory_items", "price", "price DECIMAL(10,2) NOT NULL DEFAULT 0.00");
  await ensureColumn("inventory_items", "deleted_at", "deleted_at TIMESTAMP NULL");

  // Normalize old enum values before changing the role definition.
  try {
    await pool.query("UPDATE users SET role = 'viewer' WHERE role = 'staff'");
  } catch {
    // The old enum may already have been migrated.
  }
  await pool.query(
    "ALTER TABLE users MODIFY COLUMN role ENUM('admin','manager','viewer') NOT NULL DEFAULT 'viewer'",
  );

  await pool.query("ALTER TABLE transactions MODIFY COLUMN date DATETIME NOT NULL");

  // Existing installations may have the old cascading foreign key. Replace it
  // with RESTRICT so transaction history cannot be destroyed by deleting an item.
  const [fkRows] = await pool.query(
    `SELECT CONSTRAINT_NAME
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'transactions'
       AND COLUMN_NAME = 'inventory_id'
       AND REFERENCED_TABLE_NAME = 'inventory_items'`,
  );
  for (const row of fkRows) {
    const [rules] = await pool.query(
      `SELECT DELETE_RULE
       FROM information_schema.REFERENTIAL_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE()
         AND TABLE_NAME = 'transactions'
         AND CONSTRAINT_NAME = ?`,
      [row.CONSTRAINT_NAME],
    );
    if (rules[0] && rules[0].DELETE_RULE !== "RESTRICT" && rules[0].DELETE_RULE !== "NO ACTION") {
      await pool.query(
        `ALTER TABLE transactions DROP FOREIGN KEY \`${row.CONSTRAINT_NAME}\``,
      );
      await pool.query(
        `ALTER TABLE transactions
         ADD CONSTRAINT fk_transactions_inventory
         FOREIGN KEY (inventory_id) REFERENCES inventory_items(id) ON DELETE RESTRICT`,
      );
    }
  }

  // Ensure indexes exist on databases that predate the current schema.
  async function indexExists(table, index) {
    const [rows] = await pool.query(
      `SELECT 1 FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [table, index],
    );
    return rows.length > 0;
  }

  if (!(await indexExists("transactions", "idx_tx_item_type_date"))) {
    await pool.query(
      "CREATE INDEX idx_tx_item_type_date ON transactions (inventory_id, transaction_type, date)",
    );
  }
  if (!(await indexExists("transactions", "idx_tx_date"))) {
    await pool.query("CREATE INDEX idx_tx_date ON transactions (date)");
  }
  if (!(await indexExists("audit_log", "idx_audit_created"))) {
    await pool.query("CREATE INDEX idx_audit_created ON audit_log (created_at, id)");
  }
  if (!(await indexExists("audit_log", "idx_audit_user"))) {
    await pool.query("CREATE INDEX idx_audit_user ON audit_log (user_id, created_at)");
  }
  if (!(await indexExists("audit_log", "idx_audit_action"))) {
    await pool.query("CREATE INDEX idx_audit_action ON audit_log (action, created_at)");
  }
  if (!(await indexExists("audit_log", "idx_audit_entity"))) {
    await pool.query("CREATE INDEX idx_audit_entity ON audit_log (entity, created_at)");
  }

  await pool.query(`
    CREATE OR REPLACE VIEW inventory_stock_view AS
    SELECT
      b.*,
      b.count_beginning + b.total_purchased - b.total_sold AS count_ending,
      b.lead_time * (b.max_sales - b.avg_daily_usage) AS safety_stock,
      b.avg_daily_usage * b.lead_time
        + b.lead_time * (b.max_sales - b.avg_daily_usage) AS reorder_point
    FROM (
      SELECT
        i.id, i.name, i.price, i.count_beginning, i.lead_time,
        i.deleted_at, i.created_at, i.updated_at,
        COALESCE(s.total_purchased, 0) AS total_purchased,
        COALESCE(s.total_sold, 0) AS total_sold,
        COALESCE(s.max_sales, 0) AS max_sales,
        COALESCE(s.avg_daily_usage, 0) AS avg_daily_usage
      FROM inventory_items i
      LEFT JOIN (
        SELECT
          inventory_id,
          SUM(CASE WHEN transaction_type = 'Purchased' THEN quantity ELSE 0 END) AS total_purchased,
          SUM(CASE WHEN transaction_type = 'Sold' THEN quantity ELSE 0 END) AS total_sold,
          MAX(CASE WHEN transaction_type = 'Sold' THEN quantity ELSE 0 END) AS max_sales,
          SUM(CASE WHEN transaction_type = 'Sold' THEN quantity ELSE 0 END)
            / NULLIF(COUNT(DISTINCT CASE WHEN transaction_type = 'Sold' THEN date END), 0)
            AS avg_daily_usage
        FROM transactions
        GROUP BY inventory_id
      ) s ON s.inventory_id = i.id
    ) b
  `);
}

module.exports = { migrate };
