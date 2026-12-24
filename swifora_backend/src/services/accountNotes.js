// Team notes on a driver's, a customer's or a store's file in the dashboard,
// and on an order or a report.
// Whoever may open the file reads its notes and adds one; a note is removed
// by the one who wrote it or by the owner. A removed note goes to the file's
// notes archive (who removed it and when), which whoever may open the file
// reads too. The staff log records each note added or removed (ROUTE_RULES
// in services/adminPermissions.js).
const express = require('express');
const mongoose = require('mongoose');
const AccountNote = require('../models/AccountNote');
const User = require('../models/User');
const Store = require('../models/Store');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const Report = require('../models/Report');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerError } = require('../security/errorResponse');
const { formatDateTime } = require('./displayTime');

const NOTES_SHOWN = 100;
const { NOTE_MAX_LENGTH } = AccountNote;

const SUBJECT_MISSING = Object.freeze({
  driver: 'السائق غير موجود',
  user: 'الزبون غير موجود',
  store: 'المتجر غير موجود',
  order: 'الطلب غير موجود',
  storeOrder: 'الطلب غير موجود',
  report: 'البلاغ غير موجود',
});
// The kinds that are a record of their own, not an account.
const RECORDS = Object.freeze({ store: Store, order: Order, storeOrder: StoreOrder, report: Report });

/** Whether what the note would be about exists. */
async function subjectExists(kind, id) {
  if (RECORDS[kind]) return Boolean(await RECORDS[kind].exists({ _id: id }));
  const role = kind === 'driver' ? 'provider' : 'customer';
  return Boolean(await User.exists({ _id: id, role, deleted: { $ne: true } }));
}

/** The text to save, or an error message for the person writing it. */
function noteText(value) {
  if (typeof value !== 'string') return { error: 'اكتب الملاحظة أولاً' };
  const text = value.replace(/\r\n/g, '\n').trim();
  if (!text) return { error: 'اكتب الملاحظة أولاً' };
  if (text.length > NOTE_MAX_LENGTH) return { error: `الملاحظة أطول من ${NOTE_MAX_LENGTH} حرف` };
  return { text };
}

function canRemove(note, adminUser) {
  if (adminUser?.isOwner === true) return true;
  return Boolean(note.authorId) && String(note.authorId) === String(adminUser?.id || '');
}

/** A note as the dashboard shows it to [adminUser]. */
function noteView(note, adminUser, timeFormat) {
  if (note.removedAt) {
    return {
      id: String(note._id),
      text: note.text,
      authorName: note.authorName || 'حساب محذوف',
      authorIsOwner: note.authorIsOwner === true,
      createdAt: note.createdAt,
      createdAtText: formatDateTime(note.createdAt, timeFormat),
      removedAt: note.removedAt,
      removedAtText: formatDateTime(note.removedAt, timeFormat),
      removedByName: note.removedByName || 'حساب محذوف',
    };
  }
  return {
    id: String(note._id),
    text: note.text,
    authorName: note.authorName || 'حساب محذوف',
    authorIsOwner: note.authorIsOwner === true,
    mine: Boolean(note.authorId) && String(note.authorId) === String(adminUser?.id || ''),
    canRemove: canRemove(note, adminUser),
    createdAt: note.createdAt,
    createdAtText: formatDateTime(note.createdAt, timeFormat),
  };
}

async function listNotes(kind, subject, adminUser) {
  // Notes written before the archive have no removedAt: null matches them.
  const query = { kind, subject, removedAt: null };
  const [notes, total, archived] = await Promise.all([
    AccountNote.find(query).sort({ createdAt: -1, _id: -1 }).limit(NOTES_SHOWN).lean(),
    AccountNote.countDocuments(query),
    AccountNote.countDocuments({ kind, subject, removedAt: { $ne: null } }),
  ]);
  return {
    notes: notes.map((note) => noteView(note, adminUser, adminUser?.timeFormat)),
    total,
    shown: notes.length,
    archived,
  };
}

/** The removed notes of one file, the latest removed first. */
async function listArchivedNotes(kind, subject, adminUser) {
  const query = { kind, subject, removedAt: { $ne: null } };
  const [notes, total] = await Promise.all([
    AccountNote.find(query).sort({ removedAt: -1, _id: -1 }).limit(NOTES_SHOWN).lean(),
    AccountNote.countDocuments(query),
  ]);
  return {
    notes: notes.map((note) => noteView(note, adminUser, adminUser?.timeFormat)),
    total,
    shown: notes.length,
  };
}

/** The notes go with what they were about (the archived ones too). */
function removeNotesOf(kind, subjects) {
  return AccountNote.deleteMany({ kind, subject: { $in: subjects } });
}

/**
 * Notes on reports that are gone: a closed report is removed by its expiry
 * date after a year (services/dataRetention.js), with nothing to tell us.
 */
async function removeOrphanReportNotes() {
  const subjects = await AccountNote.distinct('subject', { kind: 'report' });
  if (subjects.length === 0) return 0;
  const kept = new Set((await Report.distinct('_id', { _id: { $in: subjects } })).map(String));
  const gone = subjects.filter((id) => !kept.has(String(id)));
  if (gone.length === 0) return 0;
  return (await removeNotesOf('report', gone)).deletedCount || 0;
}

/**
 * GET / POST /:id/notes and DELETE /:id/notes/:noteId, for one kind of file.
 * Mounted on the dashboard routes of what the notes are about.
 */
function accountNotesRoutes(kind) {
  if (!AccountNote.NOTE_KINDS.includes(kind)) throw new Error(`unknown note kind: ${kind}`);
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id', 'noteId']);

  router.get('/:id/notes', async (req, res) => {
    try {
      res.json({ success: true, ...(await listNotes(kind, req.params.id, req.adminUser)) });
    } catch (err) {
      sendInternalServerError(res, err);
    }
  });

  router.get('/:id/notes/archive', async (req, res) => {
    try {
      res.json({ success: true, ...(await listArchivedNotes(kind, req.params.id, req.adminUser)) });
    } catch (err) {
      sendInternalServerError(res, err);
    }
  });

  router.post('/:id/notes', async (req, res) => {
    try {
      const { text, error } = noteText(req.body?.note);
      if (error) return res.status(400).json({ success: false, message: error });
      if (!await subjectExists(kind, req.params.id)) {
        return res.status(404).json({ success: false, message: SUBJECT_MISSING[kind] });
      }
      const admin = req.adminUser || {};
      const note = await AccountNote.create({
        kind,
        subject: req.params.id,
        text,
        authorId: mongoose.isValidObjectId(admin.id) ? admin.id : null,
        authorName: admin.fullName || admin.email || '',
        authorIsOwner: admin.isOwner === true,
      });
      return res.status(201).json({
        success: true,
        message: 'أُضيفت الملاحظة',
        note: noteView(note.toObject(), admin, admin.timeFormat),
      });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });

  router.delete('/:id/notes/:noteId', async (req, res) => {
    try {
      const note = await AccountNote.findOne({
        _id: req.params.noteId, kind, subject: req.params.id, removedAt: null,
      }).lean();
      if (!note) return res.status(404).json({ success: false, message: 'الملاحظة غير موجودة' });
      if (!canRemove(note, req.adminUser)) {
        return res.status(403).json({ success: false, message: 'يحذف الملاحظةَ كاتبُها أو المدير فقط' });
      }
      // Into the archive: kept with who removed it and when.
      const admin = req.adminUser || {};
      const moved = await AccountNote.updateOne({ _id: note._id, removedAt: null }, {
        $set: {
          removedAt: new Date(),
          removedById: mongoose.isValidObjectId(admin.id) ? admin.id : null,
          removedByName: admin.fullName || admin.email || '',
        },
      });
      if (moved.modifiedCount === 0) {
        return res.status(404).json({ success: false, message: 'الملاحظة غير موجودة' });
      }
      return res.json({ success: true, message: 'نُقلت الملاحظة إلى الأرشيف', note: note.text });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });

  return router;
}

module.exports = {
  NOTES_SHOWN,
  NOTE_MAX_LENGTH,
  accountNotesRoutes,
  listNotes,
  listArchivedNotes,
  noteText,
  canRemove,
  removeNotesOf,
  removeOrphanReportNotes,
};
