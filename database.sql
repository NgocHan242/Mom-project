CREATE DATABASE IF NOT EXISTS momproject
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE momproject;

CREATE TABLE IF NOT EXISTS admin_accounts (
  id TINYINT UNSIGNED NOT NULL DEFAULT 1,
  username VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sdt VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT chk_admin_accounts_singleton CHECK (id = 1),
  CONSTRAINT uq_admin_accounts_username UNIQUE (username),
  CONSTRAINT chk_admin_accounts_username CHECK (
    CHAR_LENGTH(username) BETWEEN 3 AND 32
    AND REGEXP_LIKE(username, '^[a-z0-9][a-z0-9._-]{2,31}$', 'c')
  ),
  CONSTRAINT chk_admin_accounts_sdt CHECK (
    CHAR_LENGTH(sdt) = 10
    AND REGEXP_LIKE(sdt, '^0[0-9]{9}$', 'c')
  )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS orders (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  submission_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'pending',
  created_at VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  updated_at VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_name VARCHAR(100) NOT NULL,
  customer_phone VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quantity SMALLINT UNSIGNED NOT NULL,
  gift_quantity SMALLINT UNSIGNED NOT NULL,
  received_quantity SMALLINT UNSIGNED NOT NULL,
  address VARCHAR(300) NOT NULL,
  note VARCHAR(500) NOT NULL DEFAULT '',
  address_ready TINYINT(1) NOT NULL DEFAULT 0,
  is_sa_dec_city TINYINT(1) NOT NULL DEFAULT 0,
  distance_km DECIMAL(7, 1) NULL,
  delivery_fee INT UNSIGNED NULL,
  goods_total INT UNSIGNED NOT NULL,
  order_total INT UNSIGNED NULL,
  deposit_amount INT UNSIGNED NULL,
  PRIMARY KEY (id),
  CONSTRAINT uq_orders_submission_key UNIQUE (submission_key),
  INDEX idx_orders_created_at (created_at),
  CONSTRAINT chk_orders_status CHECK (
    status IN ('pending', 'confirmed', 'preparing', 'delivering', 'completed', 'cancelled')
  ),
  CONSTRAINT chk_orders_quantity CHECK (quantity BETWEEN 1 AND 100)
) ENGINE=InnoDB;
