// Safety on a trip (the owner, 2026-12-18), for the customer and the driver
// of an order under way:
// - «طوارئ»: the phone calls the police (100) and the team gets an alert
//   with the order and where the person is: a report «طوارئ» in the
//   reports pages (about the other side), and a dashboard push.
// - «شارك رحلتي»: a link to send on WhatsApp. It opens a public page with
//   the driver's first name, their vehicle plate and where they are now,
//   until the order ends; then it says the trip ended.
const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Report = require('../models/Report');
const User = require('../models/User');
const { alertAdmins } = require('./adminAlerts');
const { formatDateTime } = require('./displayTime');

const ACTIVE = ['accepted', 'fulfilling'];
const SOS_CATEGORY = 'طوارئ';
// Two presses close together are one alert.
const SOS_REPEAT_MS = 2 * 60 * 1000;
// The driver's place older than this is shown as old.
const FRESH_LOCATION_MS = 5 * 60 * 1000;

class TripSafetyError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const notActive = () => new TripSafetyError(404, 'TRIP_NOT_ACTIVE', 'ما في رحلة شغّالة على هذا الطلب.');

/** The order under way of [userId] (its customer or its driver), and who they are. */
async function activeOrderOf(orderId, userId) {
  if (!mongoose.isValidObjectId(orderId)) throw notActive();
  const order = await Order.findOne({ _id: orderId, status: { $in: ACTIVE } })
    .select('customerId providerId status type +shareToken')
    .lean();
  if (!order || !order.providerId) throw notActive();
  const me = String(userId);
  const side = String(order.customerId) === me ? 'customer' : String(order.providerId) === me ? 'driver' : null;
  if (!side) throw notActive();
  return { order, side };
}

function pointOf(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

const mapLink = (point) => `https://maps.google.com/?q=${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;

/**
 * «طوارئ»: a report «طوارئ» about the other side, with the order and the
 * place ([lat], [lng] from the phone, or the last one known), and an alert
 * to the team. A second press within two minutes is the same report.
 */
async function raiseSos({ orderId, userId, lat, lng, now = new Date() }) {
  const { order, side } = await activeOrderOf(orderId, userId);
  const recent = await Report.findOne({
    reporterId: userId,
    category: SOS_CATEGORY,
    orderId: order._id,
    createdAt: { $gte: new Date(now.getTime() - SOS_REPEAT_MS) },
  }).lean();
  if (recent) return { report: recent, repeated: true };

  const [me, other] = await Promise.all([
    User.findById(userId).select('fullName publicId phone lastLatitude lastLongitude lastLocationUpdate').lean(),
    User.findById(side === 'customer' ? order.providerId : order.customerId).select('publicId').lean(),
  ]);
  const point = pointOf(lat, lng)
    || (me?.lastLatitude != null ? pointOf(me.lastLatitude, me.lastLongitude) : null);
  const who = side === 'customer' ? 'الزبون' : 'السائق';
  const lines = [
    `🚨 ضغط ${who} زر «طوارئ» أثناء الطلب ${String(order._id)}.`,
    `الوقت: ${formatDateTime(now)}`,
    point ? `المكان: ${mapLink(point)}` : 'المكان: غير معروف (الموقع مسكّر على تلفونه).',
    me?.phone ? `رقمه: ${me.phone}` : '',
    'اتصل فيه فوراً، وتابع الرحلة من تفاصيل الطلب.',
  ].filter(Boolean);
  const report = await Report.create({
    reportId: `SOS-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    // About the other side of the trip.
    reportType: side === 'customer' ? 'driver' : 'user',
    reporterId: userId,
    reporter: String(userId),
    reportedPublicId: other?.publicId || '-',
    reportedUserId: side === 'customer' ? order.providerId : order.customerId,
    category: SOS_CATEGORY,
    orderId: order._id,
    content: lines.join('\n').slice(0, 2000),
  });
  alertAdmins('sos');
  return { report, repeated: false };
}

/** «شارك رحلتي»: the order's public link (made once). */
async function shareLink({ orderId, userId, baseUrl }) {
  const { order } = await activeOrderOf(orderId, userId);
  let token = order.shareToken;
  if (!token) {
    token = crypto.randomBytes(18).toString('base64url');
    await Order.updateOne({ _id: order._id, shareToken: null }, { $set: { shareToken: token } });
    const saved = await Order.findById(order._id).select('+shareToken').lean();
    token = saved.shareToken;
  }
  return `${baseUrl}/trip/${token}`;
}

/** What the public page shows for [token], or null when it is unknown. */
async function tripView(token, { now = new Date() } = {}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
  const order = await Order.findOne({ shareToken: token }).select('status providerId completedAt').lean();
  if (!order) return null;
  if (!ACTIVE.includes(order.status)) return { ended: true, status: order.status };
  const driver = order.providerId
    ? await User.findById(order.providerId).select('fullName vehiclePlate lastLatitude lastLongitude lastLocationUpdate').lean()
    : null;
  const point = driver && driver.lastLatitude != null ? pointOf(driver.lastLatitude, driver.lastLongitude) : null;
  const at = driver?.lastLocationUpdate ? new Date(driver.lastLocationUpdate) : null;
  return {
    ended: false,
    status: order.status,
    driverName: String(driver?.fullName || '').trim().split(/\s+/)[0] || '',
    plate: driver?.vehiclePlate || '',
    map: point ? mapLink(point) : '',
    at,
    fresh: Boolean(at && now - at <= FRESH_LOCATION_MS),
  };
}

/**
 * The order's safety for the team's order details: whether the trip was
 * shared, and each «طوارئ» pressed on it (who, when, its report).
 */
async function safetyOfOrder(order) {
  const [shared, reports] = await Promise.all([
    Order.exists({ _id: order._id, shareToken: { $type: 'string' } }),
    Report.find({ orderId: order._id, category: SOS_CATEGORY })
      .sort({ createdAt: 1 })
      .select('reportId reportType reporterId status createdAt')
      .lean(),
  ]);
  const customerId = String(order.customerId?._id || order.customerId || '');
  return {
    shared: Boolean(shared),
    sos: reports.map((report) => ({
      reportId: report.reportId,
      reportType: report.reportType,
      by: String(report.reporterId) === customerId ? 'customer' : 'driver',
      status: report.status,
      at: report.createdAt,
    })),
  };
}

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function tripPageHtml(view) {
  let body;
  if (!view) {
    body = '<h1>الرابط مش صحيح</h1><p>تأكد من الرابط اللي وصلك.</p>';
  } else if (view.ended) {
    body = '<div class="mark ok">&#10003;</div><h1>انتهت الرحلة</h1><p>هالرابط ما بيعرض المكان بعد ما تنتهي الرحلة.</p>';
  } else {
    const rows = [
      view.driverName ? `<div class="row"><span>السائق</span><b>${escapeHtml(view.driverName)}</b></div>` : '',
      view.plate ? `<div class="row"><span>رقم السيارة</span><b dir="ltr">${escapeHtml(view.plate)}</b></div>` : '',
      `<div class="row"><span>الحالة</span><b>${view.status === 'fulfilling' ? 'بالطريق' : 'السائق جاي'}</b></div>`,
      view.at ? `<div class="row"><span>آخر مكان</span><b>${escapeHtml(formatDateTime(view.at))}${view.fresh ? '' : ' (قديم)'}</b></div>` : '',
    ].join('');
    body = `<h1>رحلة سويفورا</h1>${rows}${view.map
      ? `<a class="button" href="${escapeHtml(view.map)}" rel="noopener noreferrer" target="_blank">شوف المكان على الخريطة</a>`
      : '<p>المكان مش متوفر هلأ.</p>'}<p class="small">الصفحة بتتحدّث كل 30 ثانية لحد ما توصل الرحلة.</p>`;
  }
  const refresh = view && !view.ended ? '<meta http-equiv="refresh" content="30">' : '';
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${refresh}
<title>رحلة - سويفورا</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f4f6fb; font-family: Tahoma, Arial, sans-serif; color: #1f2937; }
  .card { background: #fff; width: 100%; max-width: 420px; margin: 24px; padding: 28px 24px; border-radius: 18px;
    box-shadow: 0 8px 30px rgba(0,0,0,.08); text-align: center; }
  h1 { font-size: 22px; margin: 0 0 16px; color: #0B1C29; }
  .row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #eef0f4; font-size: 16px; }
  .row span { color: #6b7280; }
  .button { display: block; margin-top: 20px; padding: 14px; border-radius: 12px; background: #00707A; color: #fff;
    font-weight: bold; text-decoration: none; font-size: 17px; }
  p { font-size: 15px; line-height: 1.8; color: #4b5563; }
  .small { font-size: 13px; color: #9ca3af; }
  .mark { width: 64px; height: 64px; line-height: 64px; margin: 0 auto 14px; border-radius: 50%; color: #fff; font-size: 32px; }
  .ok { background: #16a34a; }
</style>
</head>
<body>
<main class="card">${body}<p class="small">سويفورا</p></main>
</body>
</html>`;
}

/** GET /trip/:token: the public page. */
async function tripPage(req, res) {
  let view;
  try {
    view = await tripView(req.params.token);
  } catch (_) {
    return res.status(500).type('text/plain; charset=utf-8').send('حدث خطأ. حاول بعد قليل.');
  }
  res.set('Content-Security-Policy', PAGE_CSP);
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  return res.status(view ? 200 : 404).type('html').send(tripPageHtml(view));
}

module.exports = {
  SOS_CATEGORY,
  SOS_REPEAT_MS,
  safetyOfOrder,
  TripSafetyError,
  raiseSos,
  shareLink,
  tripPage,
  tripPageHtml,
  tripView,
};
