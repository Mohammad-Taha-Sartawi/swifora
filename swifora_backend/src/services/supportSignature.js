// The name on a support line (the owner, 2026-12-16, 2026-12-21). The app
// shows it inside the bubble. Kept on each message as sent, so a later change
// does not change the old ones.
//   The owner: who they chose to speak as in that conversation — «موظفات»
//   (a name by turn), «المدير» or «ميرنا» (services/supportVoice.js).
//   A staff account: the name the owner gave the account, as
//   «الاسم · فريق الدعم»; staff cannot choose or change it.
const Admin = require('../models/Admin');
const { signatureOfVoice, voiceFor } = require('./supportVoice');

// The title on a staff member's lines.
const STAFF_TITLE = 'فريق الدعم';

/**
 * The signature to put on a support message from [adminUser] in [userId]'s
 * conversation, or null for none.
 */
async function signatureFor(adminUser, userId) {
  if (!adminUser?.id) return null;
  const admin = await Admin.findById(adminUser.id).select('fullName isOwner').lean();
  if (!admin) return null;
  if (admin.isOwner === true) {
    return userId ? signatureOfVoice(await voiceFor(userId)) : null;
  }
  const name = String(admin.fullName || '').replace(/\s+/g, ' ').trim();
  return name ? { title: STAFF_TITLE, name } : null;
}

module.exports = { STAFF_TITLE, signatureFor };
