// The owner's name in support chats (the owner, 2026-12-16): the owner picks
// «موظف» or «موظفة» and writes a name; each line they send in a support chat
// carries it, and the app shows it inside the bubble («سارة · موظفة دعم»).
// Kept on each message as sent, so changing the name later does not change
// the old ones. A staff account's lines carry the name the owner gave the
// account, as «الاسم · فريق الدعم»; staff cannot choose or change it.
const Admin = require('../models/Admin');

const TITLES = Object.freeze(['موظف', 'موظفة']);
// The title on a staff member's lines.
const STAFF_TITLE = 'فريق الدعم';
const MAX_NAME = 30;

/**
 * A signature from a request body: { signature } (null clears it), or
 * { error } in Arabic.
 */
function signatureFromBody(body) {
  if (body?.clear === true) return { signature: null };
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
  if (!TITLES.includes(title)) return { error: 'اختر «موظف» أو «موظفة».' };
  if (Array.from(name).length < 2) return { error: 'اكتب الاسم (حرفين على الأقل).' };
  if (Array.from(name).length > MAX_NAME) return { error: `الاسم أطول من ${MAX_NAME} حرفاً.` };
  if (/[<>{}\\/@#$%^*=|~`]|https?:|www\./i.test(name)) {
    return { error: 'الاسم يكون حروف ومسافات بس.' };
  }
  return { signature: { title, name } };
}

/**
 * The signature to put on a support message from [adminUser]: the owner's
 * chosen one (or null when none), or a staff account's own name.
 */
async function signatureFor(adminUser) {
  if (!adminUser?.id) return null;
  const admin = await Admin.findById(adminUser.id).select('fullName isOwner supportSignature').lean();
  if (!admin) return null;
  if (admin.isOwner === true) {
    const signature = admin.supportSignature;
    if (!signature?.title || !signature?.name) return null;
    return { title: signature.title, name: signature.name };
  }
  const name = String(admin.fullName || '').replace(/\s+/g, ' ').trim();
  return name ? { title: STAFF_TITLE, name } : null;
}

module.exports = { STAFF_TITLE, TITLES, signatureFor, signatureFromBody };
