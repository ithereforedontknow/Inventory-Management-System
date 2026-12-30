CREATE DATABASE IF NOT EXISTS inventory_db;
USE inventory_db;

-- Authoritative schema. Application startup also runs idempotent migrations
-- and creates the initial administrator from ADMIN_PASSWORD.

CREATE TABLE IF NOT EXISTS users (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    username      VARCHAR(50)  NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role          ENUM('admin', 'manager', 'viewer') NOT NULL DEFAULT 'viewer',
    is_active     TINYINT(1)   NOT NULL DEFAULT 1,
    token_version INT UNSIGNED NOT NULL DEFAULT 0,
    last_login    TIMESTAMP    NULL,
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS inventory_items (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    name            VARCHAR(255) NOT NULL UNIQUE,
    price           DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    count_beginning INT          NOT NULL DEFAULT 0,
    lead_time       INT          NOT NULL DEFAULT 3,
    deleted_at      TIMESTAMP    NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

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
);

CREATE TABLE IF NOT EXISTS purchase_details (
    transaction_id INT PRIMARY KEY,
    supplier_name  VARCHAR(255) NOT NULL,
    CONSTRAINT fk_purchase_transaction
      FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
);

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
);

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
) b;
