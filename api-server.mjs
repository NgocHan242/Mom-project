import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import {
  authenticateAdmin,
  createAdmin,
  createAdminPool,
  getAdminSummary,
  updateAdmin,
  updateAdminPassword,
} from "./admin-database.mjs";
import { createOrder, listOrders, updateOrder } from "./order-database.mjs";

const sharedKey = process.env.ADMIN_API_KEY || "";
const maxBodyBytes = 8_000;
const pool = createAdminPool();

if (sharedKey.length < 32) {
  throw new Error("Set ADMIN_API_KEY to a random secret of at least 32 characters.");
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

function hasValidApiKey(request) {
  const header = request.headers.authorization || "";
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return false;
  const provided = Buffer.from(header.slice(prefix.length));
  const expected = Buffer.from(sharedKey);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxBodyBytes) throw Object.assign(new Error("Request body too large."), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON body."), { status: 400 });
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

  if (request.method === "GET" && url.pathname === "/healthz") {
    try {
      await pool.execute("SELECT 1");
      return sendJson(response, 200, { ok: true });
    } catch {
      return sendJson(response, 503, { ok: false });
    }
  }

  if (!url.pathname.startsWith("/v1/")) {
    return sendJson(response, 404, { error: "Not found." });
  }
  if (!hasValidApiKey(request)) return sendJson(response, 401, { error: "Unauthorized." });

  try {
    if (request.method === "POST" && url.pathname === "/v1/orders") {
      const body = await readJson(request);
      const result = await createOrder(body, pool);
      return sendJson(response, result.created ? 201 : 200, {
        created: result.created,
        orderCode: result.orderCode,
        status: result.status,
      });
    }

    if (request.method === "GET" && url.pathname === "/v1/orders") {
      return sendJson(response, 200, { orders: await listOrders(pool) });
    }

    const orderId = url.pathname.match(/^\/v1\/orders\/([a-f0-9-]{36})$/i)?.[1];
    if (request.method === "PATCH" && orderId) {
      const body = await readJson(request);
      const order = await updateOrder(orderId, body, pool);
      return order
        ? sendJson(response, 200, { order })
        : sendJson(response, 404, { error: "Không tìm thấy đơn hàng." });
    }

    if (request.method !== "POST" || !url.pathname.startsWith("/v1/admin/")) {
      return sendJson(response, 404, { error: "Not found." });
    }
    const body = await readJson(request);

    if (url.pathname === "/v1/admin/status") {
      const account = await getAdminSummary(pool);
      return sendJson(response, 200, {
        configured: Boolean(account),
        account: account ? { username: account.username, sdt: account.sdt } : null,
      });
    }

    if (url.pathname === "/v1/admin/login") {
      const account = await authenticateAdmin(body.username, body.password, pool);
      if (!account) return sendJson(response, 401, { error: "Tên đăng nhập hoặc mật khẩu chưa đúng." });
      return sendJson(response, 200, { ok: true, account });
    }

    if (url.pathname === "/v1/admin/setup") {
      if (await getAdminSummary(pool)) return sendJson(response, 409, { error: "Admin account already exists." });
      const account = await createAdmin(body, pool);
      return sendJson(response, 201, { ok: true, account });
    }

    if (url.pathname === "/v1/admin/update") {
      const account = await updateAdmin(body, pool);
      return sendJson(response, 200, { ok: true, account });
    }

    if (url.pathname === "/v1/admin/password") {
      const account = await updateAdminPassword(body.password, pool);
      return sendJson(response, 200, { ok: true, account });
    }

    return sendJson(response, 404, { error: "Not found." });
  } catch (error) {
    const status = Number(error?.status) || (error?.name === "AdminInputError" ? 400 : error?.code === "ER_DUP_ENTRY" ? 409 : 500);
    const message = error?.code === "ER_DUP_ENTRY"
      ? "Tên đăng nhập đã được sử dụng. Hãy chọn tên khác."
      : status < 500 ? error.message || "Invalid input." : "Request could not be completed.";
    return sendJson(response, status, { error: message, ...(error?.fields ? { fields: error.fields } : {}) });
  }
});

const port = Number(process.env.PORT || process.env.API_PORT || 10_000);
server.listen(port, "0.0.0.0", () => {
  console.log(`Momproject admin API listening on port ${port}`);
});

async function shutdown() {
  server.close();
  await pool.end();
}

process.on("SIGTERM", () => { void shutdown(); });
process.on("SIGINT", () => { void shutdown(); });
