const UNIT_PRICE = 8_000;
const FREE_LOCAL_MINIMUM = 12;
const NEARBY_FEE = 15_000;
const DISTANT_FEE = 30_000;
const allowedStatuses = new Set(["pending", "confirmed", "preparing", "delivering", "completed", "cancelled"]);

function invalid(message, fields) {
  const error = new Error(message);
  error.name = "OrderInputError";
  error.status = 400;
  error.fields = fields;
  return error;
}

function codeFor(id) {
  return `FL-${id.slice(0, 8).toUpperCase()}`;
}

function fromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    submissionKey: row.submission_key,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    quantity: Number(row.quantity),
    giftQuantity: Number(row.gift_quantity),
    receivedQuantity: Number(row.received_quantity),
    address: row.address,
    note: row.note,
    addressReady: Number(row.address_ready),
    isSaDecCity: Number(row.is_sa_dec_city),
    distanceKm: row.distance_km === null ? null : Number(row.distance_km),
    deliveryFee: row.delivery_fee === null ? null : Number(row.delivery_fee),
    goodsTotal: Number(row.goods_total),
    orderTotal: row.order_total === null ? null : Number(row.order_total),
    depositAmount: row.deposit_amount === null ? null : Number(row.deposit_amount),
  };
}

function validateOrder(input) {
  const idempotencyKey = typeof input?.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const phone = typeof input?.phone === "string" ? input.phone.trim() : "";
  const phoneDigits = phone.replace(/\D/g, "");
  const address = typeof input?.address === "string" ? input.address.trim() : "";
  const note = typeof input?.note === "string" ? input.note.trim() : "";
  const quantity = Number(input?.quantity);
  const addressReady = input?.addressReady === true;

  if (!/^[a-f0-9-]{36}$/i.test(idempotencyKey)) throw invalid("Mã gửi đơn không hợp lệ.");
  if (name.length < 2 || name.length > 100) throw invalid("Tên người nhận cần có từ 2 đến 100 ký tự.");
  if (phoneDigits.length < 9 || phoneDigits.length > 15) throw invalid("Số điện thoại chưa đúng.");
  if (address.length < 5 || address.length > 300) throw invalid("Địa chỉ cần có từ 5 đến 300 ký tự.");
  if (note.length > 500) throw invalid("Ghi chú không được dài quá 500 ký tự.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw invalid("Số hũ cần nằm trong khoảng từ 1 đến 100.");

  let distanceKm = null;
  let deliveryFee = null;
  let isSaDecCity = false;
  if (addressReady) {
    const submittedDistance = Number(input.distanceKm);
    if (!Number.isFinite(submittedDistance) || submittedDistance < 0 || submittedDistance > 1000) {
      throw invalid("Chưa xác định được khoảng cách giao hàng.");
    }
    if (typeof input.isSaDecCity !== "boolean") throw invalid("Chưa xác định được khu vực giao hàng.");
    distanceKm = Math.round(submittedDistance * 10) / 10;
    isSaDecCity = input.isSaDecCity;
    deliveryFee = isSaDecCity && quantity > FREE_LOCAL_MINIMUM
      ? 0
      : distanceKm <= 5 ? NEARBY_FEE : DISTANT_FEE;
    if (Number(input.deliveryFee) !== deliveryFee) throw invalid("Phí giao đã thay đổi. Vui lòng kiểm tra lại hóa đơn.");
  }

  const giftQuantity = Math.floor(quantity / 12);
  const goodsTotal = quantity * UNIT_PRICE;
  const orderTotal = deliveryFee === null ? null : goodsTotal + deliveryFee;
  const depositAmount = orderTotal === null ? null : orderTotal > 300_000 ? Math.round(orderTotal * 0.3) : 0;
  return {
    idempotencyKey,
    name,
    phone,
    address,
    note,
    quantity,
    giftQuantity,
    receivedQuantity: quantity + giftQuantity,
    addressReady,
    isSaDecCity,
    distanceKm,
    deliveryFee,
    goodsTotal,
    orderTotal,
    depositAmount,
  };
}

export async function createOrder(input, pool) {
  const order = validateOrder(input);
  const [existingRows] = await pool.execute(
    "SELECT * FROM orders WHERE submission_key = ? LIMIT 1",
    [order.idempotencyKey],
  );
  if (existingRows[0]) {
    const existing = fromRow(existingRows[0]);
    return { created: false, orderCode: codeFor(existing.id), status: existing.status };
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await pool.execute(
      `INSERT INTO orders (
        id, submission_key, status, created_at, updated_at, customer_name, customer_phone,
        quantity, gift_quantity, received_quantity, address, note, address_ready, is_sa_dec_city,
        distance_km, delivery_fee, goods_total, order_total, deposit_amount
      ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, order.idempotencyKey, now, now, order.name, order.phone, order.quantity,
        order.giftQuantity, order.receivedQuantity, order.address, order.note,
        Number(order.addressReady), Number(order.isSaDecCity), order.distanceKm, order.deliveryFee,
        order.goodsTotal, order.orderTotal, order.depositAmount,
      ],
    );
    return { created: true, orderCode: codeFor(id), status: "pending" };
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") {
      const [duplicateRows] = await pool.execute(
        "SELECT * FROM orders WHERE submission_key = ? LIMIT 1",
        [order.idempotencyKey],
      );
      if (duplicateRows[0]) {
        const duplicate = fromRow(duplicateRows[0]);
        return { created: false, orderCode: codeFor(duplicate.id), status: duplicate.status };
      }
    }
    throw error;
  }
}

export async function listOrders(pool) {
  const [rows] = await pool.execute("SELECT * FROM orders ORDER BY created_at DESC LIMIT 150");
  return rows.map(fromRow);
}

export async function updateOrder(id, input, pool) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw invalid("Mã đơn không hợp lệ.");
  const status = typeof input?.status === "string" ? input.status.trim() : undefined;
  const hasStatus = status !== undefined;
  const hasDeliveryFee = Object.hasOwn(input || {}, "deliveryFee");
  const deliveryFee = input?.deliveryFee;
  if (hasStatus && !allowedStatuses.has(status)) throw invalid("Trạng thái đơn không hợp lệ.");
  if (hasDeliveryFee && (!Number.isInteger(deliveryFee) || ![0, 15_000, 30_000].includes(deliveryFee))) {
    throw invalid("Phí giao cần là 0đ, 15.000đ hoặc 30.000đ.");
  }
  if (!hasStatus && !hasDeliveryFee) throw invalid("Chưa có thay đổi nào để lưu.");

  const [rows] = await pool.execute("SELECT * FROM orders WHERE id = ? LIMIT 1", [id]);
  if (!rows[0]) return null;
  const current = fromRow(rows[0]);
  const changes = ["updated_at = ?"];
  const values = [new Date().toISOString()];
  if (hasStatus) {
    changes.push("status = ?");
    values.push(status);
  }
  if (hasDeliveryFee) {
    const total = current.goodsTotal + deliveryFee;
    changes.push("delivery_fee = ?", "order_total = ?", "deposit_amount = ?");
    values.push(deliveryFee, total, total > 300_000 ? Math.round(total * 0.3) : 0);
  }
  values.push(id);
  await pool.execute(`UPDATE orders SET ${changes.join(", ")} WHERE id = ?`, values);
  const [updatedRows] = await pool.execute("SELECT * FROM orders WHERE id = ? LIMIT 1", [id]);
  return fromRow(updatedRows[0]);
}

