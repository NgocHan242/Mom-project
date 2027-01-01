import mysql from "mysql2/promise";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const PASSWORD_BYTES = 32;
const MAX_SCRYPT_MEMORY = 64 * 1024 * 1024;

function scryptAsync(password, salt, options) {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, PASSWORD_BYTES, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export function validateAdminInput(input) {
  const errors = {};
  const username = typeof input?.username === "string" ? input.username.trim().toLowerCase() : "";
  const password = typeof input?.password === "string" ? input.password : "";
  const sdt = typeof input?.sdt === "string" ? input.sdt.trim() : "";

  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    errors.username = "Tên đăng nhập cần 3–32 ký tự: chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang.";
  }
  if (password.length < 12 || password.length > 128) {
    errors.password = "Mật khẩu cần từ 12 đến 128 ký tự.";
  }
  if (!/^0[0-9]{9}$/.test(sdt)) {
    errors.sdt = "Số điện thoại cần đúng 10 chữ số và bắt đầu bằng 0.";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    value: { username, password, sdt },
  };
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derivedKey = await scryptAsync(password, salt, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
    maxmem: MAX_SCRYPT_MEMORY,
  });
  return [
    "scrypt",
    SCRYPT_COST,
    SCRYPT_BLOCK_SIZE,
    SCRYPT_PARALLELIZATION,
    salt.toString("base64url"),
    derivedKey.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string") return false;
  const [algorithm, costText, blockSizeText, parallelizationText, saltText, keyText, extra] = storedHash.split("$");
  if (algorithm !== "scrypt" || extra !== undefined || !saltText || !keyText) return false;

  const cost = Number(costText);
  const blockSize = Number(blockSizeText);
  const parallelization = Number(parallelizationText);
  if (
    !Number.isInteger(cost) || cost < 2 || cost > 65_536 ||
    !Number.isInteger(blockSize) || blockSize < 1 || blockSize > 16 ||
    !Number.isInteger(parallelization) || parallelization < 1 || parallelization > 4
  ) return false;

  let salt;
  let expected;
  try {
    salt = Buffer.from(saltText, "base64url");
    expected = Buffer.from(keyText, "base64url");
  } catch {
    return false;
  }
  if (salt.length !== 16 || expected.length !== PASSWORD_BYTES) return false;

  const actual = await scryptAsync(password, salt, {
    N: cost,
    r: blockSize,
    p: parallelization,
    maxmem: MAX_SCRYPT_MEMORY,
  });
  return timingSafeEqual(actual, expected);
}

export function createAdminPool() {
  const user = process.env.MYSQL_USER?.trim();
  const password = process.env.MYSQL_PASSWORD;
  if (!user || !password) {
    throw new Error("Set MYSQL_USER and MYSQL_PASSWORD in environment variables first.");
  }

  const port = Number(process.env.MYSQL_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("MYSQL_PORT must be a valid TCP port.");
  }

  const sslCa = process.env.MYSQL_SSL_CA?.trim();
  const tlsServername = process.env.MYSQL_TLS_SERVERNAME?.trim();
  return mysql.createPool({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port,
    user,
    password,
    database: process.env.MYSQL_DATABASE || "momproject",
    charset: "utf8mb4",
    ssl: {
      ...(sslCa ? { ca: sslCa } : {}),
      ...(tlsServername ? { servername: tlsServername } : {}),
      rejectUnauthorized: true,
    },
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
  });
}

export async function createAdmin(input, pool = createAdminPool()) {
  const checked = validateAdminInput(input);
  if (!checked.valid) {
    const error = new Error("Admin input validation failed.");
    error.name = "AdminInputError";
    error.fields = checked.errors;
    throw error;
  }

  const passwordHash = await hashPassword(checked.value.password);
  const [result] = await pool.execute(
    "INSERT INTO admin_accounts (id, username, password_hash, sdt) VALUES (1, ?, ?, ?)",
    [checked.value.username, passwordHash, checked.value.sdt],
  );
  return { id: result.insertId, username: checked.value.username, sdt: checked.value.sdt };
}

export async function getAdminSummary(pool = createAdminPool()) {
  const [rows] = await pool.execute(
    "SELECT id, username, sdt FROM admin_accounts WHERE id = 1 LIMIT 1",
  );
  return rows[0] || null;
}

export async function updateAdmin(input, pool = createAdminPool()) {
  const checked = validateAdminInput(input);
  if (!checked.valid) {
    const error = new Error("Admin input validation failed.");
    error.name = "AdminInputError";
    error.fields = checked.errors;
    throw error;
  }

  const account = await getAdminSummary(pool);
  if (!account) throw new Error("Admin account is not configured.");
  const passwordHash = await hashPassword(checked.value.password);
  await pool.execute(
    "UPDATE admin_accounts SET username = ?, password_hash = ?, sdt = ? WHERE id = ?",
    [checked.value.username, passwordHash, checked.value.sdt, account.id],
  );
  return { id: account.id, username: checked.value.username, sdt: checked.value.sdt };
}

export async function updateAdminPassword(password, pool = createAdminPool()) {
  if (typeof password !== "string" || password.length < 12 || password.length > 128) {
    const error = new Error("Mật khẩu cần từ 12 đến 128 ký tự.");
    error.name = "AdminInputError";
    error.fields = { password: error.message };
    throw error;
  }
  const account = await getAdminSummary(pool);
  if (!account) throw new Error("Admin account is not configured.");
  const passwordHash = await hashPassword(password);
  await pool.execute("UPDATE admin_accounts SET password_hash = ? WHERE id = ?", [passwordHash, account.id]);
  return { id: account.id, username: account.username, sdt: account.sdt };
}

export async function authenticateAdmin(usernameInput, password, pool = createAdminPool()) {
  const username = typeof usernameInput === "string" ? usernameInput.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) || typeof password !== "string") return null;

  const [rows] = await pool.execute(
    "SELECT id, username, password_hash, sdt FROM admin_accounts WHERE username = ? LIMIT 1",
    [username],
  );
  const account = rows[0];
  if (!account || !(await verifyPassword(password, account.password_hash))) return null;
  return { id: account.id, username: account.username, sdt: account.sdt };
}
