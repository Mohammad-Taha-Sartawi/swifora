const {
  sendInternalServerError,
  isDatabaseUnavailableError,
  sendDatabaseUnavailable,
} = require('./security/errorResponse');
const { clientRequestError } = require('./security/requestInput');
const { createAdminBrowserHeaders } = require('./security/adminBrowserHeaders');
const { adminCsrfProtection } = require('./security/adminCsrf');
const adminAuditLogger = require('./middleware/adminAuditLog');
require('dotenv').config();
// Errors that escape every request handler go to the log too.
require('./services/errorLog').installProcessErrorHandlers();
const express = require('express');
const compression = require('compression');
const { computeAssetVersion, staticCacheHeaders } = require('./services/staticAssets');
const http = require('http');
const mongoose = require('mongoose');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');
const { alertUnconfirmedDeliveries, autoConfirmDeliveriesAndNotify } = require('./services/deliveryCompletion');
const { notifyOldDriverApps, startCodeGrace } = require('./services/codeRequired');
const { loadAppConfig } = require('./config');
const {
  expireStaleOffers,
  finalizeExpiredOrders,
  reopenOrdersWithoutLiveOffers,
} = require('./services/orderLifecycle');
const { endUnansweredOrdersAndNotify, notifyOrdersWithoutDrivers } = require('./services/unansweredOrders');
const { createOrderSweep } = require('./services/orderSweep');
const { expireStoreOrders } = require('./services/storeOrders');
const { alertStoreOrdersWithoutDriver } = require('./services/storeHandover');
const { runPickupSweep } = require('./services/storePickupFlow');
const { repairStoreOrderMoney } = require('./services/storeMoneyRepair');
const { alertUnansweredReturns } = require('./services/storeReturns');
const { runStoreBillingSweep } = require('./services/storeBilling');
const { createAdminSessionMiddleware } = require('./middleware/adminSession');
const requireAdminSession = require('./middleware/requireAdminSession');
const adminDevices = require('./services/adminDevices');
const { dashboardAlertsOf } = require('./services/staffAlertSettings');
const { outsideWork, runWorkTimeSweep } = require('./services/staffWorkTime');
const emptyBody = require('./middleware/emptyBody');
const requireAdminPermission = require('./middleware/requireAdminPermission');
const { dashboardAccount } = require('./services/dashboardAccount');
const { supportRoomOf } = require('./services/supportLive');
const authenticateSocket = require('./socket/authenticateSocket');
const {
  watchSocketSessionExpiry,
  stopSocketSessionExpiry,
} = require('./socket/socketSessionExpiry');
const {
  isActiveAdminAccount,
  adminSessionVersionMatches,
} = require('./services/adminAccounts');
const {
  isActiveMobileAccount,
  mobileSessionVersionMatches,
} = require('./services/mobileSession');
const { settleTimedFreeze } = require('./services/timedFreeze');
const { driverOrderRooms } = require('./services/driverRooms');
const { createOriginGuard, corsOptionsForRequest, socketOriginAllowed } = require('./security/originPolicy');
const {
  isSafeUploadExtension,
} = require('./services/adImageStorage');
const authRoutes = require('./routes/auth');
const orderRoutes = require('./routes/orders');
const deliveryPhotoRoutes = require('./routes/deliveryPhotos');
const providerRoutes = require('./routes/provider');
const offerRoutes = require('./routes/offers');
const orderChatRoutes = require('./routes/orderChat');
const notificationRoutes = require('./routes/notifications');
const reportRoutes = require('./routes/reports');
const chatRoutes = require('./routes/chat');
const userRoutes = require('./routes/users');
const adRoutes = require('./routes/ads');
const locationRoutes = require('./routes/locations');
const storeRoutes = require('./routes/stores');
const storeCatalogRoutes = require('./routes/storeCatalog');
const storeOrderRoutes = require('./routes/storeOrders');
const storeOrderChatRoutes = require('./routes/storeOrderChat');
const appUpdateRoutes = require('./routes/appUpdate');
const { seedLocationCatalog } = require('./services/locationCatalog');
const { loadPlaceChanges, refreshPlaces } = require('./services/placeChanges');
const {
  dispatchLateCrossGovernorateOrders,
  startLocationRefreshSchedule,
  stopLocationRefreshSchedule,
} = require('./services/crossGovernorate');

const adminAuthRoutes = require('./routes/adminAuth');
const adminDriverRoutes = require('./routes/adminDrivers');
const adminUserRoutes = require('./routes/adminUsers');
const adminReportRoutes = require('./routes/adminReports');
const adminCommissionRoutes = require('./routes/adminCommissions');
const adminAreaRoutes = require('./routes/adminAreas');
const adminBroadcastRoutes = require('./routes/adminBroadcast');
const adminAppUpdateRoutes = require('./routes/adminAppUpdate');
const adminChatRoutes = require('./routes/adminChat');
const adminOrderRoutes = require('./routes/adminOrders');
const adminDeletionRequestRoutes = require('./routes/adminDeletionRequests');
const adminDeletedAccountRoutes = require('./routes/adminDeletedAccounts');
const adminFeedbackRoutes = require('./routes/adminFeedback');
const feedbackRoutes = require('./routes/feedback');
const adminPushRoutes = require('./routes/adminPush');
const adminApiRoutes = require('./routes/adminApi');
const legalRoutes = require('./routes/legal');
const { verifyEmailPage } = require('./services/emailVerification');
const { webDeletionRouter } = require('./services/webDeletion');
const adminAdRoutes = require('./routes/adminAds');
const adminStoreRoutes = require('./routes/adminStores');
const adminStoreItemRoutes = require('./routes/adminStoreItems');
const adminRatingRoutes = require('./routes/adminRatings');
const adminPaymentConfirmationRoutes = require('./routes/adminPaymentConfirmation');
const adminCommissionExemptionRoutes = require('./routes/adminCommissionExemptions');
const adminCustomerRefundRoutes = require('./routes/adminCustomerRefunds');
const adminStaffRequestRoutes = require('./routes/adminStaffRequests');
const adminAccountReportRoutes = require('./routes/adminAccountReports');
const adminStaffRoutes = require('./routes/adminStaff');
const adminStaffTemplateRoutes = require('./routes/adminStaffTemplates');
const adminApprovalRuleRoutes = require('./routes/adminApprovalRules');
const adminStaffAccessRoutes = require('./routes/adminStaffAccess');
const adminActivityRoutes = require('./routes/adminActivity');
const adminMaintenanceRoutes = require('./routes/adminMaintenance');
const adminCodeDeadlineRoutes = require('./routes/adminCodeDeadline');
const adminPlaceRoutes = require('./routes/adminPlaces');
const adminMoneySettingsRoutes = require('./routes/adminMoneySettings');
const adminMoneyAccountRoutes = require('./routes/adminMoneyAccount');
const adminServerHealthRoutes = require('./routes/adminServerHealth');
const adminProblemsRoutes = require('./routes/adminProblems');
const adminLegalVersionsRoutes = require('./routes/adminLegalVersions');
const adminEmailConfirmationRoutes = require('./routes/adminEmailConfirmation');
const adminInsuranceRoutes = require('./routes/adminInsurance');
const adminDemoKitRoutes = require('./routes/adminDemoKits');
const insuranceRoutes = require('./routes/insurance');
const { maintenanceGate, maintenanceStatus } = require('./services/maintenance');
const { templateOf } = require('./services/noticeTexts');
const { offered: readyTextsOffered } = require('./services/readyTexts');
const { startBillingSweep, stopBillingSweep } = require('./services/commissionBilling');
const { startWorkHoursSweep, stopWorkHoursSweep } = require('./services/workHours');
const { startBroadcastSchedule, stopBroadcastSchedule } = require('./services/broadcastSchedule');
const { startOrderRings, stopOrderRings } = require('./services/orderRings');
const OrderRing = require('./models/OrderRing');
const { startServerHealthChecks, stopServerHealthChecks } = require('./services/serverHealth');
const {
  startDeletedAccountsPurge,
  stopDeletedAccountsPurge,
} = require('./services/deletedAccounts');
const { createGracefulShutdown } = require('./services/gracefulShutdown');

const app = express();
// Gzip/deflate responses (dashboard JS/CSS/HTML and JSON): several times
// smaller downloads, much faster on phones.
app.use(compression());
const appConfig = loadAppConfig();
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
const isProduction = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  referrerPolicy: {
    policy: 'no-referrer',
  },
}));

function getLanIp() {
  const ifaces = os.networkInterfaces();
  // Skip virtual adapters (VMware, VirtualBox, Hyper-V, WSL) — phones can't reach them
  const virtualNames = /vmware|virtualbox|vethernet|wsl|hyper-v|loopback/i;
  const candidates = [];
  for (const name of Object.keys(ifaces)) {
    if (virtualNames.test(name)) continue;
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) candidates.push(iface.address);
    }
  }
  // Prefer common home-LAN ranges over anything else
  const preferred = candidates.find(ip => ip.startsWith('192.168.1.') || ip.startsWith('192.168.0.') || ip.startsWith('10.'));
  return preferred || candidates[0] || '127.0.0.1';
}
const lanIp = isProduction ? null : getLanIp();

app.use(createOriginGuard({
  allowedOrigins: appConfig.allowedOrigins,
}));

app.use(cors((req, callback) => {
  callback(
    null,
    corsOptionsForRequest(
      req,
      appConfig.allowedOrigins,
    ),
  );
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// A request without a body still gets req.body = {} (Express 5 leaves it
// undefined), so a route answers "missing field", not 500.
app.use(emptyBody);
app.use(cookieParser());

const uploadedFilesRoot = path.join(__dirname, '..', 'uploads');

app.use('/uploads', (req, res, next) => {
  if (!isSafeUploadExtension(req.path)) {
    return res.status(404).end();
  }

  res.set({
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-site',
    'Cache-Control': 'private, max-age=86400',
    'Content-Disposition': 'inline',
  });

  return next();
}, express.static(uploadedFilesRoot, {
  dotfiles: 'deny',
  index: false,
}));

const publicRoot = path.join(__dirname, 'public');
// Pages link CSS/JS with ?v=<assetVersion> so browsers cache them long-term.
app.locals.assetVersion = computeAssetVersion(publicRoot);
app.use('/data', express.static(path.join(publicRoot, 'data'), { setHeaders: staticCacheHeaders }));
app.use(express.static(publicRoot, { setHeaders: staticCacheHeaders }));

// Set once the owner's places were read (or could not be): a request answered
// before that would refuse a village he added, or save an old name for good.
let placesRead = false;

app.use('/api', (req, res, next) => {
  if (req.path === '/health' || req.path === '/config') {
    return next();
  }

  if (placesRead && mongoose.connection.readyState === 1) {
    return next();
  }

  return sendDatabaseUnavailable(res);
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views', 'admin'));

// Set once SIGTERM/SIGINT arrives: no reconnects or new background work.
let shuttingDown = false;

const mongoClientPromise = new Promise((resolve) => {
  const resolveWhenConnected = () => {
    if (mongoose.connection.readyState === 1) {
      try {
        resolve(mongoose.connection.getClient());
        return;
      } catch (_) {}
    }

    if (shuttingDown) return;
    setTimeout(resolveWhenConnected, 1000).unref();
  };

  resolveWhenConnected();
});

const sessionMiddleware = createAdminSessionMiddleware({
  clientPromise: mongoClientPromise,
  sessionSecret: appConfig.sessionSecret,
});
app.use(sessionMiddleware);

const adminBrowserHeaders =
  createAdminBrowserHeaders();

app.use(
  '/admin',
  adminBrowserHeaders,
);

app.use(
  '/admin',
  adminAuditLogger,
);

app.use((req, res, next) => {
  res.locals.currentUser = req.session.admin || null;
  next();
});

const Order = require('./models/Order');
const Offer = require('./models/Offer');
const RejectedOrder = require('./models/RejectedOrder');
const Notification = require('./models/Notification');
const ChatMessage = require('./models/ChatMessage');
const SupportImage = require('./models/SupportImage');
const ContactRequest = require('./models/ContactRequest');
const SupportAutoReply = require('./models/SupportAutoReply');
const BroadcastMessage = require('./models/BroadcastMessage');
const CommissionPayment = require('./models/CommissionPayment');
const Rating = require('./models/Rating');
const CustomerRating = require('./models/CustomerRating');
const CommissionSetting = require('./models/CommissionSetting');
const DriverSubscriptionCharge = require('./models/DriverSubscriptionCharge');
const PushToken = require('./models/PushToken');
const AdminAuditLog = require('./models/AdminAuditLog');
const Admin = require('./models/Admin');
const AdStat = require('./models/AdStat');
const AdEventUser = require('./models/AdEventUser');
const { startLiveUpdates } = require('./services/liveUpdates');
const { migrateAdminsFromUsers } = require('./services/adminMigration');
const { ensureAdminOwner } = require('./services/adminOwner');
const StaffActivity = require('./models/StaffActivity');
const adminPresence = require('./services/adminPresence');
const {
  adminSessionProblem,
  canReadSupportChat,
  watchAdminSocket,
} = require('./socket/adminSocketSession');
const { onStaffActivity, applyStaffActivityRetention } = require('./services/staffActivity');
const { alertAdmins } = require('./services/adminAlerts');
const Ad = require('./models/Ad');
const Feedback = require('./models/Feedback');
const DeletedAccount = require('./models/DeletedAccount');
const IdentityLock = require('./models/IdentityLock');
const PlaceChange = require('./models/PlaceChange');
const PlaceStop = require('./models/PlaceStop');
const OrderEvent = require('./models/OrderEvent');
const OrderPriceChange = require('./models/OrderPriceChange');
const AccountChange = require('./models/AccountChange');
const DriverNameRequest = require('./models/DriverNameRequest');
const BroadcastRecipient = require('./models/BroadcastRecipient');
const ScheduledBroadcast = require('./models/ScheduledBroadcast');
const User = require('./models/User');
const Report = require('./models/Report');
const { applyRetentionPolicies } = require('./services/dataRetention');
const {
  backfillDriverLastSeen,
  startSeenReminders,
  stopSeenReminders,
} = require('./services/driverPresence');
const { keepVersionsInForce } = require('./services/legalVersions');
const { startLegalNotices, stopLegalNotices } = require('./services/legalNotices');

const MONGO_RETRY_DELAYS_MS = Object.freeze([
  5000,
  10000,
  20000,
  30000,
]);

let mongoRetryIndex = 0;
let mongoConnecting = false;
let mongoRetryTimer = null;
let offerCleanupTimer = null;

async function ensureMongoIndexes() {
  // The staff log keeps 60 days now: its index gets the new time first.
  try {
    if (await applyStaffActivityRetention()) console.log('Staff activity log: kept 60 days');
  } catch (error) {
    console.error('Staff activity retention not changed:', error.message);
  }
  await Promise.all([
    Order.createIndexes(),
    Offer.createIndexes(),
    RejectedOrder.createIndexes(),
    Notification.createIndexes(),
    ChatMessage.createIndexes(),
    SupportImage.createIndexes(),
    ContactRequest.createIndexes(),
    SupportAutoReply.createIndexes(),
    BroadcastMessage.createIndexes(),
    Report.createIndexes(),
    CommissionPayment.createIndexes(),
    Rating.createIndexes(),
    CustomerRating.createIndexes(),
    CommissionSetting.createIndexes(),
    DriverSubscriptionCharge.createIndexes(),
    PushToken.createIndexes(),
    AdminAuditLog.createIndexes(),
    StaffActivity.createIndexes(),
    Admin.createIndexes(),
    AdStat.createIndexes(),
    AdEventUser.createIndexes(),
    Ad.createIndexes(),
    Feedback.createIndexes(),
    DeletedAccount.createIndexes(),
    IdentityLock.createIndexes(),
    PlaceChange.createIndexes(),
    PlaceStop.createIndexes(),
    OrderEvent.createIndexes(),
    OrderPriceChange.createIndexes(),
    AccountChange.createIndexes(),
    DriverNameRequest.createIndexes(),
    BroadcastRecipient.createIndexes(),
    ScheduledBroadcast.createIndexes(),
    // The owner's «الأعطال» page (routes/adminProblems.js).
    require('./models/ServerProblem').createIndexes(),
    require('./models/FailedMail').createIndexes(),
    require('./models/LooseFile').createIndexes(),
    require('./models/LegalVersion').createIndexes(),
    require('./models/LegalAcceptance').createIndexes(),
    require('./models/LegalAppSeen').createIndexes(),
    require('./models/FieldRep').createIndexes(),
    require('./models/RepLink').createIndexes(),
    require('./models/RepPayment').createIndexes(),
    require('./models/RepInvoice').createIndexes(),
    require('./models/GovernorateChange').createIndexes(),
    OrderRing.createIndexes(),
  ]);
  console.log('Indexes ready');
  // Older records get the one-year keep-then-delete dates too.
  try {
    const retention = await applyRetentionPolicies();
    if (retention.broadcasts || retention.contacts || retention.reports) {
      console.log(`Retention dates set: ${retention.broadcasts} broadcasts, ${retention.contacts} guest conversations, ${retention.reports} reports`);
    }
  } catch (error) {
    console.error('Retention dates not set:', error.message);
  }
  // «رمز الاستلام» is a must: old driver apps have a week from here.
  try {
    await startCodeGrace();
  } catch (error) {
    console.error('Delivery code grace not started:', error.message);
  }
  // Drivers from before "last seen" get it now (24 hours to open the app).
  try {
    const drivers = await backfillDriverLastSeen();
    if (drivers) console.log(`Last seen set for ${drivers} drivers`);
  } catch (error) {
    console.error('Driver last seen not set:', error.message);
  }
}

function startOfferCleanup() {
  if (offerCleanupTimer) {
    return;
  }

  // Each step on its own: one that fails is logged, the others still run.
  const sweep = createOrderSweep([
    ['auto-confirm deliveries', () => autoConfirmDeliveriesAndNotify({ io })],
    // Finished without the customer's code and nobody confirmed: the team.
    ['unconfirmed deliveries', () => alertUnconfirmedDeliveries()],
    ['old driver apps', () => notifyOldDriverApps({ io })],
    // Before "end unanswered orders": one never sent is not told "no offers".
    ['send late cross-governorate orders', () => dispatchLateCrossGovernorateOrders(io)],
    ['expire stale offers', () => expireStaleOffers()],
    ['reopen orders without a live offer', () => reopenOrdersWithoutLiveOffers()],
    ['end unanswered orders', () => endUnansweredOrdersAndNotify({ io })],
    // Suspended because no driver can take it: the customer is told.
    ['tell orders without drivers', () => notifyOrdersWithoutDrivers({ io })],
    ['finalize expired orders', () => finalizeExpiredOrders({ io })],
    // A store order nobody answered in time (services/storeOrderTimes.js).
    ['expire unanswered store orders', () => expireStoreOrders({ io })],
    ['store orders with no driver', () => alertStoreOrdersWithoutDriver({ io })],
    // «استلام من المحل»: the store's reminder after an hour, the close after 24.
    ['store pickups waiting', () => runPickupSweep({ io })],
    // A store order whose money was not booked or taken off (a restart).
    ['store order money', () => repairStoreOrderMoney()],
    // Goods on their way back 30 minutes with no answer from the store.
    ['store returns with no answer', () => alertUnansweredReturns({ io })],
    // A staff member's hours are over, or his last day (services/staffWorkTime.js).
    ['staff work hours', () => runWorkTimeSweep({ io })],
    // Store billing: cycles, notices, freezing (services/storeBilling.js).
    ['store billing', () => runStoreBillingSweep({ io })],
    // The free month: told 3 days before it ends and on the day (services/freeMonth.js).
    ['free month notices', () => require('./services/freeMonth').runFreeMonthNotices({ io })],
    // Accounts frozen for some days that are over (services/timedFreeze.js).
    ['end timed freezes', () => require('./services/timedFreeze').endTimedFreezes({ io })],
    // Drivers whose licence runs out: a month, a week, the day (services/driverLicence.js).
    ['licence reminders', () => require('./services/driverLicence').runLicenceReminders({ io })],
    // The owner's day for papers drivers miss (services/papersDue.js).
    ['driver papers', () => require('./services/papersDue').runPapersRound({ io })],
    // Pictures of papers a stop of the server left with nobody (services/looseFiles.js).
    ['loose paper files', () => require('./services/looseFiles').sweepLooseFiles()],
    // «حساب عرض» whose time is up stops by itself (services/demoKits.js).
    ['stop demo accounts', () => require('./services/demoKits').expireKits(io)],
    // «مصاريف كل شهر»: each month's entry on its day (services/moneyRules.js).
    ['monthly expenses', () => require('./services/moneyRules').writeDueEntries()],
    // The owner's places: read again, and what was being saved while a name changed.
    ['place changes', () => refreshPlaces({ io })],
  ]);

  offerCleanupTimer = setInterval(async () => {
    if (mongoose.connection.readyState !== 1) {
      return;
    }

    await sweep.run();
  }, 30000);
}

function stopOfferCleanup() {
  clearInterval(offerCleanupTimer);
  offerCleanupTimer = null;
}

async function connectMongo() {
  mongoRetryTimer = null;
  if (mongoConnecting || shuttingDown) {
    return;
  }

  mongoConnecting = true;

  try {
    await mongoose.connect(appConfig.mongodbUri, {
      serverSelectionTimeoutMS: 10000,
    });
  } catch (err) {
    const delay = MONGO_RETRY_DELAYS_MS[
      Math.min(mongoRetryIndex, MONGO_RETRY_DELAYS_MS.length - 1)
    ];
    mongoRetryIndex += 1;
    const reason = String(err?.message || err).split('\n')[0];
    console.error(`MongoDB connection failed; retrying in ${Math.round(delay / 1000)}s: ${reason}`);

    if (!shuttingDown) mongoRetryTimer = setTimeout(connectMongo, delay);
    return;
  } finally {
    mongoConnecting = false;
  }

  if (shuttingDown) return;
  console.log('MongoDB connected');
  mongoRetryIndex = 0;
  // The owner's places and fixed names, before the first request that needs
  // them; after a failure the sweep below reads them again.
  try {
    await loadPlaceChanges();
  } catch (err) {
    console.error('Place changes not read:', String(err?.message || err).split('\n')[0]);
  }
  placesRead = true;
  if (shuttingDown) return;
  startOfferCleanup();
  // Drivers in other governorates: wake their apps for a location every 10
  // minutes, also when closed.
  startLocationRefreshSchedule(() => mongoose.connection.readyState === 1);
  // Periodic commission collection: notices, grace deadlines and freezes.
  startBillingSweep({
    getIo: () => app.get('io') || null,
    isConnected: () => mongoose.connection.readyState === 1,
  });
  // Deleted accounts older than three months: removed for good.
  startDeletedAccountsPurge({ isConnected: () => mongoose.connection.readyState === 1 });
  // The server's disk, memory and processor: the owner is told in time.
  startServerHealthChecks({ isConnected: () => mongoose.connection.readyState === 1 });
  // Working hours that act: drivers' availability and stores' open switch
  // at each start and end, for those who turned it on.
  startWorkHoursSweep({
    isConnected: () => mongoose.connection.readyState === 1,
    getIo: () => app.get('io') || null,
  });
  // Group messages with a day and a time, sent when it comes.
  startBroadcastSchedule({
    isConnected: () => mongoose.connection.readyState === 1,
    getIo: () => app.get('io') || null,
  });
  // A new order rings again every 15 seconds until it is opened.
  startOrderRings({ isConnected: () => mongoose.connection.readyState === 1 });
  // Drivers about to drop out after 24 hours without the app: warned.
  startSeenReminders({
    isConnected: () => mongoose.connection.readyState === 1,
    getIo: () => app.get('io') || null,
  });

  try {
    await ensureMongoIndexes();
  } catch (err) {
    console.error('MongoDB index initialization failed:', String(err?.message || err).split('\n')[0]);
  }

  // Today's terms and privacy policy are kept as their first version, and a
  // notice about a new one that a stopped server did not finish goes on.
  try {
    await keepVersionsInForce();
  } catch (err) {
    console.error('Legal versions not kept:', String(err?.message || err).split('\n')[0]);
  }
  startLegalNotices(() => app.get('io') || null);

  // Administrators live in their own "admins" collection; move any left in
  // "users" (older installs) once, keeping ids, passwords and 2FA.
  try {
    await migrateAdminsFromUsers({ log: (line) => console.log(line) });
  } catch (err) {
    console.error('Admin account migration failed:', String(err?.message || err).split('\n')[0]);
  }

  // The dashboard owner (every permission, manages staff accounts).
  try {
    const owner = await ensureAdminOwner();
    if (owner) console.log('Dashboard owner set');
  } catch (err) {
    console.error('Dashboard owner setup failed:', String(err?.message || err).split('\n')[0]);
  }

  try {
    const { seeded, count } = await seedLocationCatalog();
    console.log(`Location catalog ${seeded ? 'seeded' : 'up to date'} (${count} governorates)`);
  } catch (err) {
    console.error('Location catalog seed failed:', String(err?.message || err).split('\n')[0]);
  }
  // What was being saved while a place's name changed, when the server stopped.
  try {
    await refreshPlaces({ io });
  } catch (err) {
    console.error('Place changes not finished:', String(err?.message || err).split('\n')[0]);
  }

  ensureLiveUpdates();
}

// Live dashboard/app updates from database changes (services/liveUpdates.js).
// Starts once both the database and the socket server are up.
let liveUpdates = null;
function ensureLiveUpdates() {
  if (shuttingDown || liveUpdates || !io || mongoose.connection.readyState !== 1) return;
  liveUpdates = startLiveUpdates({ io, db: mongoose.connection.db });
  console.log('Live updates started');
}

connectMongo();

mongoose.connection.on('disconnected', () => {
  if (shuttingDown) return;
  console.error('MongoDB disconnected; waiting for automatic reconnect');
});

mongoose.connection.on('reconnected', () => {
  console.log('MongoDB reconnected');
});

mongoose.connection.on('error', (error) => {
  console.error('MongoDB connection error:', String(error?.message || error).split('\n')[0]);
});

let server;
let io;

const setupIO = () => {
  io = new Server(server, {
    cors: {
      origin: appConfig.allowedOrigins,
      credentials: true,
    },
    allowRequest: (req, callback) => {
      callback(
        null,
        socketOriginAllowed(
          req,
          appConfig.allowedOrigins,
        ),
      );
    },
  });
  io.engine.use(sessionMiddleware);

// Whether a mobile account still holds the session [identity] came from:
// same session version, active, no forced password change.
async function mobileSocketSessionValid(identity) {
  const user =
    await User.findById(
      identity.id,
      'role status deleted sessionVersion mustChangePassword frozenUntil',
    );
  await settleTimedFreeze(user);

  return mobileSessionVersionMatches(
    user,
    identity.sessionVersion,
  )
    && isActiveMobileAccount(
      user,
      identity.role,
    )
    && user.mustChangePassword !== true;
}

io.use(async (socket, next) => {
  try {
    const identity =
      authenticateSocket(
        socket,
        appConfig.jwtSecret,
      );

    if (identity.role === 'admin') {
      const admin =
        await Admin.findById(
          identity.id,
          'role status deleted sessionVersion isOwner permissions permissionsVersion governorates mustChangePassword adminTotpEnabled signedIn signedOutBefore workHours lastWorkDay',
        );

      if (
        !isActiveAdminAccount(admin)
        || !adminSessionVersionMatches(
          admin,
          identity.sessionVersion,
        )
      ) {
        throw new Error(
          'Invalid authentication',
        );
      }

      // The session's own limits apply to its live connection too: 12
      // hours from sign-in and 30 minutes without use.
      if (adminSessionProblem(socket.request?.session?.admin)) {
        throw new Error(
          'Invalid authentication',
        );
      }
      // Signed out from the list of its devices, or not its hours now.
      if (
        adminDevices.wasSignedOut(admin, socket.request.session.admin, socket.request.sessionID)
        || outsideWork(admin)
      ) {
        throw new Error(
          'Invalid authentication',
        );
      }

      // Support messages reach only accounts allowed to read the chats,
      // once a new password and two-factor sign-in are set up.
      // Those of some governorates hear of their conversations only.
      socket.adminSupportRoom = canReadSupportChat(admin) ? supportRoomOf(admin) : '';
      socket.adminIsOwner = admin.isOwner === true;
    } else if (!(await mobileSocketSessionValid(identity))) {
      throw new Error(
        'Invalid authentication',
      );
    }

    socket.userId = identity.id;
    socket.userRole = identity.role;

    if (identity.expiresAt) {
      const remaining =
        identity.expiresAt
        - Date.now();

      if (remaining <= 0) {
        throw new Error(
          'Invalid authentication',
        );
      }

      // At the token's expiry the account is checked again rather than
      // the connection cut: the app renews its token without reconnecting
      // (socket/socketSessionExpiry.js).
      watchSocketSessionExpiry(socket, {
        expiresAt: identity.expiresAt,
        sessionStillValid: () => mobileSocketSessionValid(identity),
      });
    }

    next();
  } catch (err) {
    next(new Error('Invalid authentication'));
  }
});

io.on('connection', async (socket) => {
  socket.on('disconnect', () => {
    stopSocketSessionExpiry(socket);
  });

  if (socket.userRole === 'admin') {
    if (socket.adminSupportRoom) socket.join(socket.adminSupportRoom);
    socket.join('admins');
    socket.join(`admin:${socket.userId}`);
    // One browser of the account: signing it out cuts it alone.
    socket.join(adminDevices.roomOf(adminDevices.sessionKey(socket.request.sessionID)));
    // The owner hears about staff activity and who is in the dashboard.
    if (socket.adminIsOwner) socket.join('owners');
    adminPresence.connect(socket.userId, socket.id);
    // Ends with the session (sign-out, 12 hours, 30 minutes idle).
    watchAdminSocket(socket);
    socket.on('admin_presence', (data) => {
      adminPresence.report(socket.userId, socket.id, data);
    });
    socket.on('disconnect', () => {
      adminPresence.disconnect(socket.userId, socket.id);
    });
  } else if (socket.userRole === 'provider') {
    // Only the driver's registered area decides which new orders they hear
    // about. An area sent by the client is never trusted: it would let a
    // driver listen to another area's orders.
    try {
      const u = await User.findById(
        socket.userId,
        'area governorate governorateLevel demoKitId',
      );
      for (const room of driverOrderRooms(u || {})) socket.join(room);
    } catch {
      // Without the account's place: its own room only.
    }
  }
  socket.join(`user:${socket.userId}`);
  if (['customer', 'provider', 'store'].includes(socket.userRole)) {
    // Audience-wide live events (ads changed, a feature turned off).
    socket.join(`role:${socket.userRole}`);
  }
});

  io.engine.on('connection_error', (err) => {
    console.error('Socket connection error:', err.message);
  });

  app.set('io', io);
  ensureLiveUpdates();

  // The owner's staff page: who is in the dashboard, live.
  adminPresence.setNotifier((presence) => {
    io.to('owners').emit('staff_presence', presence);
  });
  // The owner's "سجل الحركات" badge, live; a push when the dashboard is closed.
  onStaffActivity(() => {
    io.to('owners').emit('staff_activity', {});
    alertAdmins('staff-activity');
  });
};

if (!isProduction) {
  app.get('/api/config', (req, res) => {
    // Development-only LAN discovery for Android debug builds.
    let ip = (req.socket.localAddress || '').replace(/^::ffff:/, '');

    if (
      !ip
      || ip === '::1'
      || ip === '127.0.0.1'
    ) {
      ip = lanIp;
    }

    res.json({
      lanIp: ip,
      port: parseInt(
        process.env.PORT || '3000',
        10,
      ),
    });
  });
}

app.get('/api/health', (req, res) => {
  const connected =
    mongoose.connection.readyState === 1;

  res
    .status(connected ? 200 : 503)
    .json({
      status: connected
        ? 'ok'
        : 'unavailable',
    });
});

// Maintenance mode (services/maintenance.js, switched in the dashboard's
// settings): the app's own check, then every other /api request is answered
// 503 MAINTENANCE while it is on, except the health check, the app update
// check, the legal texts and the dashboard's support inbox. The dashboard
// (/admin) and the web pages (/verify-email, /delete-account, /privacy,
// /terms) are not under /api and keep working. Live connections
// (socket.io) are left as they are: they only carry news to the app, and
// every action goes through the refused requests.
app.get('/api/maintenance', maintenanceStatus);
app.use('/api', maintenanceGate);

app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/delivery-photos', deliveryPhotoRoutes);
app.use('/api/order-chat', orderChatRoutes);
app.use('/api/provider', providerRoutes);
app.use('/api/offers', offerRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/users', userRoutes);
app.use('/api/ads', adRoutes);
app.use('/api/locations', locationRoutes);
// The stores (تسوّق): sign-up, sections, the store's own details.
app.use('/api/stores', storeRoutes);
// The official store's list of items (قائمتي) and what customers read of it.
app.use('/api/stores', storeCatalogRoutes);
// Orders from stores: the customer's and the store's sides.
app.use('/api/store-orders', storeOrderRoutes);
app.use('/api/insurance', insuranceRoutes);
// How to pay the platform and the delivery prices, as the owner set them.
app.use('/api/money-settings', require('./routes/moneySettings'));
app.use('/api/store-order-chat', storeOrderChatRoutes);
// Whether a newer version of the app is in the store (public).
app.use('/api/app', appUpdateRoutes);
// Privacy policy and terms of use (public, read-only).
// The new texts a signed-in person is asked to accept: before the public ones.
app.use('/api/legal/consent', require('./routes/legalConsent'));
app.use('/api/legal', legalRoutes);
app.use('/api/contact-links', require('./routes/contactLinks'));
// Whether a rep's code works, as it is typed in the sign-up (public).
app.use('/api/reps', require('./routes/reps'));
app.get('/privacy', legalRoutes.legalPage('privacy'));
app.get('/terms', legalRoutes.legalPage('terms'));
// The link in the sign-up email: confirms the address (public, one use).
app.get('/verify-email', verifyEmailPage);
// Asking for an account deletion without the app (the address Google Play
// asks for): an emailed link confirms it (public).
app.use('/delete-account', webDeletionRouter());
// A rep's private page (public, read only, by its secret address).
app.use('/rep', require('./routes/repPage'));

app.use('/admin', adminAuthRoutes);

app.use('/admin/drivers', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminDriverRoutes);
app.use('/admin/users', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminUserRoutes);
// Everybody who is stopped: frozen, blocked, stopped from one thing.
app.use('/admin/driver-papers', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('./routes/adminDriverPapers'));
app.use('/admin/refused-signups', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('./routes/adminRefusedSignups'));
app.use('/admin/stopped-accounts', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('./routes/adminStoppedAccounts'));
app.use('/admin/reports', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminReportRoutes);
app.use('/admin/commissions', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminCommissionRoutes);
app.use('/admin/payment-confirmation', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminPaymentConfirmationRoutes);
app.use('/admin/account-reports', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminAccountReportRoutes);
app.use('/admin/areas', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminAreaRoutes);
app.use('/admin/broadcast', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminBroadcastRoutes);
app.use('/admin/app-update', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminAppUpdateRoutes);
app.use('/admin/chat', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminChatRoutes);
app.use('/admin/orders', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminOrderRoutes);
app.use('/admin/ads', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminAdRoutes);
app.use('/admin/stores', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStoreRoutes);
app.use('/admin/store-items', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStoreItemRoutes);
app.use('/admin/ratings', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminRatingRoutes);
app.use('/admin/deletion-requests', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminDeletionRequestRoutes);
app.use('/admin/deleted-accounts', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminDeletedAccountRoutes);
app.use('/admin/feedback', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminFeedbackRoutes);
app.use('/admin/push', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminPushRoutes);
app.use('/admin/api', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminApiRoutes);
// Staff accounts and their activity log (the owner only).
app.use('/admin/staff-requests', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStaffRequestRoutes);
app.use('/admin/staff', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStaffRoutes);
app.use('/admin/staff-access', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStaffAccessRoutes);
app.use('/admin/staff-templates', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStaffTemplateRoutes);
app.use('/admin/approval-rules', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminApprovalRuleRoutes);
app.use('/admin/activity', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminActivityRoutes);
// The places list, and stopping the work in a place (services/placeStops.js).
app.use('/admin/places', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminPlaceRoutes);
// The last day of the old driver apps (services/codeRequired.js).
app.use('/admin/code-deadline', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminCodeDeadlineRoutes);
// Maintenance mode: the switch and the app's message (settings page).
app.use('/admin/maintenance', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminMaintenanceRoutes);
// The owner's money settings (services/ownerSettings.js).
app.use('/admin/money-settings', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminMoneySettingsRoutes);
// «حساب المصاري»: the owner's page (services/moneyAccount.js).
app.use('/admin/money-account', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminMoneyAccountRoutes);
// The owner's texts: the automatic notices (services/noticeTexts.js) and the
// emails (services/emailTexts.js).
app.use('/admin/texts', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('./routes/adminTexts'));
// The dashboard's ready reasons and messages (services/readyTexts.js).
app.use('/admin/ready-texts', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('./routes/adminReadyTexts'));
// The server's disk, memory and processor (services/serverHealth.js).
app.use('/admin/server-health', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminServerHealthRoutes);
app.use('/admin/problems', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminProblemsRoutes);
app.use('/admin/legal-versions', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminLegalVersionsRoutes);
// Old accounts' email confirmation: the day, the counts, a link to one account.
app.use('/admin/email-confirmation', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminEmailConfirmationRoutes);
app.use('/admin/insurance', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminInsuranceRoutes);
app.use('/admin/commission-exemptions', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminCommissionExemptionRoutes);
app.use('/admin/customer-refunds', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminCustomerRefundRoutes);
app.use('/admin/demo-kits', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminDemoKitRoutes);
// «المندوبين» (services/reps.js).
app.use('/admin/reps', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('./routes/adminReps'));

app.get('/admin', requireAdminSession, adminCsrfProtection, requireAdminPermission, async (req, res) => {
  // As the owner worded it, for the preview in the freeze window.
  const [freezeNotice, readyTexts] = await Promise.all([templateOf('account_frozen'), readyTextsOffered()]);
  res.render('index', {
    freezeNotice,
    // What the refusal, freeze and cancel windows offer (js/ready-texts.js).
    readyTexts: JSON.stringify(readyTexts),
    page: 'dashboard',
    adminTimeFormat: req.adminUser?.timeFormat === '24h' ? '24h' : '12h',
    // A saved device, and when this session ends: the page signs itself
    // out then (main.js).
    adminSession: requireAdminSession.adminSessionView(req.session.admin),
    // Which new things make a sound in it (js/alert-wishes.js).
    adminAlertWishes: dashboardAlertsOf(req.adminUser),
    // What this account may see and do: the page hides the rest (the
    // server refuses it anyway, middleware/requireAdminPermission.js).
    adminAccount: dashboardAccount(req.adminUser),
  });
});

let lastDatabaseUnavailableLogAt = 0;

app.use((err, req, res, next) => {
  if (isDatabaseUnavailableError(err)) {
    const now = Date.now();

    if (now - lastDatabaseUnavailableLogAt > 30000) {
      lastDatabaseUnavailableLogAt = now;
      console.error('Database unavailable:', String(err?.message || err).split('\n')[0]);
    }

    return sendDatabaseUnavailable(res);
  }

  // A body the client got wrong (not JSON, a bare number or text, too big,
  // wrong charset) is the client's error: 400/413 with a short reason, not a
  // 500 and not a stack trace in the log.
  const clientError = clientRequestError(err);
  if (clientError) {
    return res.status(clientError.status).json(clientError.body);
  }

  sendInternalServerError(res, err);
});

const PORT = process.env.PORT || 3000;
const HOST = isProduction ? '127.0.0.1' : '0.0.0.0';

const startServer = (retries = 3) => {
  server = http.createServer(app);
  setupIO();

  let retriesRemaining = retries;
  let retryScheduled = false;

  const attemptListen = () => {
    retryScheduled = false;
    server.listen(PORT, HOST);
  };

  server.once('listening', () => {
    console.log(`Server running on ${HOST}:${PORT}`);
    if (!isProduction) {
      console.log(
        `LAN IP: http://${lanIp}:${PORT}`,
      );
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      if (retriesRemaining > 0 && !retryScheduled) {
        retriesRemaining -= 1;
        retryScheduled = true;
        console.error(`Port ${PORT} is in use, retrying in 3s... (${retriesRemaining} left)`);
        setTimeout(attemptListen, 3000);
      } else if (retriesRemaining <= 0) {
        console.error(`Port ${PORT} still in use after max retries. Exiting.`);
        process.exit(1);
      }
      return;
    }

    console.error('Server error:', err);
    process.exit(1);
  });

  attemptListen();
};

// systemd restart/stop (SIGTERM) and Ctrl+C (SIGINT): close everything and
// exit within seconds (services/gracefulShutdown.js).
const shutdown = createGracefulShutdown({
  getServer: () => server,
  getIo: () => io,
  tasks: [
    {
      name: 'startup',
      stop: () => {
        shuttingDown = true;
        clearTimeout(mongoRetryTimer);
        mongoRetryTimer = null;
      },
    },
    { name: 'offer cleanup', stop: stopOfferCleanup },
    { name: 'location refresh', stop: stopLocationRefreshSchedule },
    { name: 'commission billing sweep', stop: stopBillingSweep },
    { name: 'deleted accounts purge', stop: stopDeletedAccountsPurge },
    { name: 'driver reminders', stop: stopSeenReminders },
    { name: 'work hours', stop: stopWorkHoursSweep },
    { name: 'scheduled messages', stop: stopBroadcastSchedule },
    { name: 'legal notices', stop: stopLegalNotices },
    { name: 'order rings', stop: stopOrderRings },
    { name: 'server health', stop: stopServerHealthChecks },
    // What was counted in the last seconds (services/serverProblems.js).
    { name: 'server problems', stop: () => require('./services/serverProblems').flushProblems() },
    {
      name: 'live updates',
      stop: async () => {
        const running = liveUpdates;
        liveUpdates = null;
        if (running) await running.stop();
      },
    },
  ],
  closeDatabase: () => mongoose.disconnect(),
});
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

startServer();
