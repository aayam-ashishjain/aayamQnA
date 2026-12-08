const crypto = require('crypto');
const { db } = require('../db/turso');
const { PLANS, grantPlanToHost } = require('./plans');

function isRazorpayConfigured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

function constantTimeHexEqual(a, b) {
  const sa = String(a || '').trim().toLowerCase();
  const sb = String(b || '').trim().toLowerCase();
  if (!sa || !sb || sa.length !== sb.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sa, 'utf8'), Buffer.from(sb, 'utf8'));
}

async function createRazorpayOrder(hostId, planCode) {
  if (!isRazorpayConfigured()) {
    const err = new Error('Online Razorpay checkout is not configured yet. Use a License Key or contact the organizer.');
    err.statusCode = 501;
    throw err;
  }

  const plan = PLANS[planCode];
  if (!plan || plan.priceInr <= 0) {
    const err = new Error('Invalid paid plan selected.');
    err.statusCode = 400;
    throw err;
  }

  const amountPaise = Math.round(plan.priceInr * 100);
  const receipt = `aayam_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const basicAuth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes: { hostId, planCode }
    })
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Razorpay order creation failed (${response.status}): ${bodyText.slice(0, 200)}`);
  }

  const rpOrder = await response.json();
  const orderId = crypto.randomUUID();

  await db.execute({
    sql: `INSERT INTO payment_orders (id, host_id, plan_code, amount_paise, currency, provider, provider_order_id, status)
          VALUES (?, ?, ?, ?, 'INR', 'razorpay', ?, 'created')`,
    args: [orderId, hostId, planCode, amountPaise, rpOrder.id]
  });

  return {
    orderId,
    razorpayOrderId: rpOrder.id,
    razorpayKeyId: process.env.RAZORPAY_KEY_ID,
    amountPaise,
    currency: 'INR',
    planCode,
    planLabel: plan.label
  };
}

async function markOrderPaidIdempotent(providerOrderId, providerPaymentId) {
  const res = await db.execute({
    sql: 'SELECT id, host_id, plan_code, status FROM payment_orders WHERE provider_order_id = ?',
    args: [providerOrderId]
  });
  const order = res.rows[0];
  if (!order) return { found: false, alreadyPaid: false };

  if (String(order.status) === 'paid') {
    return { found: true, alreadyPaid: true, hostId: String(order.host_id), planCode: String(order.plan_code) };
  }

  const updateRes = await db.execute({
    sql: `UPDATE payment_orders
          SET status = 'paid', provider_payment_id = ?, paid_at = datetime('now')
          WHERE id = ? AND status != 'paid'`,
    args: [providerPaymentId, String(order.id)]
  });

  if (updateRes.rowsAffected === 0) {
    return { found: true, alreadyPaid: true, hostId: String(order.host_id), planCode: String(order.plan_code) };
  }

  const grant = await grantPlanToHost(String(order.host_id), String(order.plan_code));
  return {
    found: true,
    alreadyPaid: false,
    hostId: String(order.host_id),
    planCode: grant.planCode,
    expiresAt: grant.expiresAt
  };
}

async function verifyClientCheckoutPayment(hostId, { orderId, razorpayPaymentId, razorpaySignature }) {
  if (!isRazorpayConfigured()) {
    const err = new Error('Razorpay is not configured.');
    err.statusCode = 501;
    throw err;
  }

  const orderRes = await db.execute({
    sql: 'SELECT id, provider_order_id, host_id FROM payment_orders WHERE id = ? AND host_id = ?',
    args: [orderId, hostId]
  });
  const order = orderRes.rows[0];
  if (!order) {
    const err = new Error('Order not found for this account.');
    err.statusCode = 404;
    throw err;
  }

  const expectedSig = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${order.provider_order_id}|${razorpayPaymentId}`)
    .digest('hex');

  if (!constantTimeHexEqual(expectedSig, razorpaySignature)) {
    const err = new Error('Invalid payment signature.');
    err.statusCode = 400;
    throw err;
  }

  return markOrderPaidIdempotent(String(order.provider_order_id), String(razorpayPaymentId));
}

function verifyWebhookSignature(rawBodyBuffer, signatureHeader) {
  const secret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  if (!secret || !signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBodyBuffer)
    .digest('hex');
  return constantTimeHexEqual(expected, signatureHeader);
}

async function generateLicenseKey(planCode, durationDays = null, note = '') {
  const plan = PLANS[planCode];
  if (!plan || planCode === 'free') {
    const err = new Error('Invalid planCode for license key.');
    err.statusCode = 400;
    throw err;
  }
  const days = durationDays && Number(durationDays) > 0 ? Number(durationDays) : plan.durationDays;
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  const prefix = planCode === 'event_pass' ? 'PASS' : planCode === 'business' ? 'BIZ' : 'PRO';
  const code = `AAYAM-${prefix}-${seg()}-${seg()}`;

  await db.execute({
    sql: 'INSERT INTO license_keys (code, plan_code, duration_days, note) VALUES (?, ?, ?, ?)',
    args: [code, planCode, days, String(note || '').slice(0, 200)]
  });

  return { code, planCode, durationDays: days, note };
}

async function redeemLicenseKey(hostId, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    const err = new Error('Enter a license key.');
    err.statusCode = 400;
    throw err;
  }

  const res = await db.execute({
    sql: 'SELECT code, plan_code, duration_days, redeemed_by_host_id FROM license_keys WHERE code = ?',
    args: [code]
  });
  const keyRow = res.rows[0];
  if (!keyRow) {
    const err = new Error('License key not found.');
    err.statusCode = 404;
    throw err;
  }
  if (keyRow.redeemed_by_host_id) {
    const err = new Error('This license key has already been redeemed.');
    err.statusCode = 409;
    throw err;
  }

  const claimRes = await db.execute({
    sql: `UPDATE license_keys
          SET redeemed_by_host_id = ?, redeemed_at = datetime('now')
          WHERE code = ? AND redeemed_by_host_id IS NULL`,
    args: [hostId, code]
  });

  if (claimRes.rowsAffected === 0) {
    const err = new Error('This license key has already been redeemed.');
    err.statusCode = 409;
    throw err;
  }

  return grantPlanToHost(hostId, String(keyRow.plan_code), Number(keyRow.duration_days));
}

module.exports = {
  isRazorpayConfigured,
  createRazorpayOrder,
  verifyClientCheckoutPayment,
  verifyWebhookSignature,
  markOrderPaidIdempotent,
  generateLicenseKey,
  redeemLicenseKey
};
