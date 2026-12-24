// The versions of the terms and the privacy policy (models/LegalVersion.js).
// A save of a changed text makes a new version and asks nobody by itself.
const Admin = require('../models/Admin');
const LegalDocument = require('../models/LegalDocument');
const LegalVersion = require('../models/LegalVersion');
const { DEFAULT_LEGAL_TEXT } = require('./legalDefaults');
const { executeTransaction } = require('./transaction');

const LEGAL_TITLES = Object.freeze({ privacy: 'سياسة الخصوصية', terms: 'شروط الاستخدام' });
const SAVE_TRIES = 3;

const latest = (key, session = null) => LegalVersion.findOne({ key }).sort({ number: -1 }).session(session).lean();

/**
 * The version in force. A text with no version yet gets one: the text of the
 * day this began, or one that came with an update of the app while nothing
 * was saved in the dashboard.
 */
async function currentVersion(key) {
  const found = await latest(key);
  const doc = await LegalDocument.findOne({ key }).lean();
  const content = doc ? doc.content || '' : DEFAULT_LEGAL_TEXT[key];
  if (found?.content === content) return found;
  const by = doc?.updatedBy ? await Admin.findById(doc.updatedBy).select('fullName').lean() : null;
  try {
    await LegalVersion.create({
      key,
      number: (found?.number || 0) + 1,
      content,
      savedAt: doc?.updatedAt || null,
      savedByName: String(by?.fullName || '').slice(0, 120),
    });
  } catch (error) {
    // Another request made it at the same moment.
    if (error?.code !== 11000) throw error;
  }
  return latest(key);
}

/** Saves [content] as the text in force. The saved document. */
async function saveLegalText({ key, content, adminId = null, adminName = '' }) {
  // Before anything is replaced: the text of until now is kept.
  await currentVersion(key);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await executeTransaction({
        startSession: () => LegalVersion.startSession(),
        work: async (session) => {
          const last = await latest(key, session);
          const now = new Date();
          if (last.content !== content) {
            await LegalVersion.create([{
              key, number: last.number + 1, content, savedAt: now, savedByName: String(adminName).slice(0, 120),
            }], { session });
          }
          return LegalDocument.findOneAndUpdate(
            { key },
            { $set: { content, updatedAt: now, updatedBy: adminId } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session },
          ).lean();
        },
      });
    } catch (error) {
      // Two saves at the same moment: the later one takes the next number.
      if (error?.code !== 11000 || attempt === SAVE_TRIES) throw error;
    }
  }
}

/** At the server's start: both texts have their version. */
const keepVersionsInForce = () => Promise.all(Object.keys(LEGAL_TITLES).map(currentVersion));

module.exports = { LEGAL_TITLES, currentVersion, keepVersionsInForce, saveLegalText };
