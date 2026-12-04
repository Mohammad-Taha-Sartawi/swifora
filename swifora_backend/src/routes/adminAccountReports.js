// Account statements (driver and customer) and driver invoices, opened from
// the account's profile in the dashboard: printable pages (print or save as
// PDF from the browser) and a CSV download that opens in Excel.
const express = require('express');
const mongoose = require('mongoose');
const { sendInternalServerFailure } = require('../security/errorResponse');
const User = require('../models/User');
const DriverInvoice = require('../models/DriverInvoice');
const { buildStatement } = require('../services/accountStatement');
const { invoiceView, invoiceListItem, SUMMARY_LABELS, invoiceDetails } = require('../services/driverInvoices');
const time = require('../services/displayTime');
const { adminCan } = require('../services/adminPermissions');
const { pageRequest, pageInfo } = require('../services/listPage');

const router = express.Router();

const KINDS = {
  driver: { role: 'provider', title: 'كشف حساب سائق' },
  user: { role: 'customer', title: 'كشف حساب زبون' },
};

function timeFormatOf(req) {
  return req.adminUser?.timeFormat === '24h' ? '24h' : '12h';
}

/** { from, to } from ?from=YYYY-MM-DD&to=YYYY-MM-DD (Palestine days, inclusive). */
function rangeOf(query) {
  const from = time.dayStart(query.from);
  const to = time.dayEnd(query.to);
  return {
    from,
    to,
    fromDay: from ? time.isoDay(from) : '',
    toDay: to ? String(query.to) : '',
  };
}

async function findAccount(kind, id) {
  const config = KINDS[kind];
  if (!config || !mongoose.isValidObjectId(id)) return null;
  const user = await User.findById(id).lean();
  if (!user || user.role !== config.role) return null;
  return user;
}

function notFound(res, message) {
  return res.status(404).type('text/plain; charset=utf-8').send(message);
}

router.get('/invoices', async (req, res) => {
  try {
    const driverId = typeof req.query.driverId === 'string' ? req.query.driverId : '';
    if (!mongoose.isValidObjectId(driverId)) return res.status(400).json({ error: 'السائق غير صحيح' });
    const paging = pageRequest(req.query);
    const [invoices, total] = await Promise.all([
      DriverInvoice.find({ driverId })
        .sort({ issuedAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      DriverInvoice.countDocuments({ driverId }),
    ]);
    res.json({ invoices: invoices.map(invoiceListItem), ...pageInfo(total, paging) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.get('/invoices/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return notFound(res, 'الفاتورة غير موجودة');
    const invoice = await DriverInvoice.findById(req.params.id).lean();
    if (!invoice) return notFound(res, 'الفاتورة غير موجودة');
    res.set('Cache-Control', 'no-store');
    res.render('driver-invoice', {
      invoice: invoiceView(await invoiceDetails(invoice), { names: true }),
      time,
      timeFormat: timeFormatOf(req),
      methodLabel: {
        driver_code: 'رمز تأكيد الدفع في التطبيق',
        driver_code_partial: 'دفعة جزئية برمز تأكيد الدفع في التطبيق',
      }[invoice.method] || 'تأكيد من لوحة التحكم',
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.get('/:kind/:id', async (req, res) => {
  try {
    const user = await findAccount(req.params.kind, req.params.id);
    if (!user) return notFound(res, 'الحساب غير موجود');
    const range = rangeOf(req.query);
    const statement = await buildStatement(user, range);
    res.set('Cache-Control', 'no-store');
    res.render('account-statement', {
      title: KINDS[req.params.kind].title,
      kind: req.params.kind,
      statement,
      summaryLabels: SUMMARY_LABELS,
      range,
      time,
      timeFormat: timeFormatOf(req),
      canExport: adminCan(req.adminUser, 'statements.export'),
      canOpenInvoices: adminCan(req.adminUser, 'invoices.view'),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// A spreadsheet cell: quoted, and never read as a formula by Excel.
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

router.get('/:kind/:id/export.csv', async (req, res) => {
  try {
    const user = await findAccount(req.params.kind, req.params.id);
    if (!user) return notFound(res, 'الحساب غير موجود');
    const range = rangeOf(req.query);
    const statement = await buildStatement(user, range);
    const format = timeFormatOf(req);
    const other = statement.perspective === 'driver' ? 'الزبون' : 'السائق';
    const rows = [
      ['التاريخ', 'الوقت', 'الحركة', 'رقم الطلب', other, 'المبلغ (شيكل)', 'العمولة (شيكل)', 'بواسطة', 'تفاصيل'],
      ...statement.entries.map((entry) => [
        time.formatDate(entry.at),
        time.formatTime(entry.at, format),
        entry.label,
        entry.orderNumber,
        entry.other,
        entry.amount === null ? '' : time.money(entry.amount),
        entry.commission === null ? '' : time.money(entry.commission),
        entry.by,
        entry.details,
      ]),
    ];
    const body = `﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
    const name = `${req.params.kind}-${statement.account.publicId || statement.account.id}-statement.csv`
      .replace(/[^A-Za-z0-9._-]/g, '_');
    res.set('Cache-Control', 'no-store');
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.type('text/csv; charset=utf-8').send(body);
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
