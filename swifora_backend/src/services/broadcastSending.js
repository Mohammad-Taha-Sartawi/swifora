// A group message as the dashboard's form sends it, checked, and its sending:
// the same for one sent now (routes/adminBroadcast.js) and one whose time
// came (services/broadcastSchedule.js).
const BroadcastMessage = require('../models/BroadcastMessage');
const {
  BROADCAST_AUDIENCES,
  BROADCAST_GROUPS,
  accountsIn,
  placesText,
  wantedPlaces,
} = require('./broadcastAudience');
const { deliver } = require('./broadcastDelivery');
const { wantedButton } = require('./broadcastButton');

const TITLE_MAX = 150;
const BODY_MAX = 2000;

/** The title and text sent, or the answer refusing them. */
function readText(body) {
  const { title, body: text } = body || {};
  if (!title || !text) {
    return { status: 200, error: 'الرجاء إدخال عنوان ونص للرسالة' };
  }
  if (
    typeof title !== 'string'
    || typeof text !== 'string'
    || title.trim().length === 0
    || text.trim().length === 0
    || title.trim().length > TITLE_MAX
    || text.trim().length > BODY_MAX
  ) {
    return { status: 400, error: 'عنوان الرسالة أو نصها أطول من الحد المسموح' };
  }
  return { title: title.trim(), body: text.trim() };
}

/** The villages of a form with a picture come as one text (public/js/broadcast-form.js). */
const areasOf = (areas) => (typeof areas === 'string' && areas ? areas.split('|') : areas);

/**
 * Everything the form of [target] says: { title, body, audience, governorate,
 * areas, link, buttonLabel }, or { status, error }. A place that is refused
 * throws PlaceError with its words.
 */
async function readForm(body, target) {
  const text = readText(body);
  if (text.error) return text;
  const audience = body.audience === undefined || body.audience === '' ? 'all' : body.audience;
  if (typeof audience !== 'string' || !Object.hasOwn(BROADCAST_GROUPS, audience)) {
    return { status: 400, error: 'اختر لمين الرسالة: الكل، الموثّقين، أو غير الموثّقين.' };
  }
  const button = await wantedButton(body, target);
  if (button.error) return { status: 400, error: button.error };
  const place = await wantedPlaces({ governorate: body.governorate, areas: areasOf(body.areas) });
  return { ...text, audience, ...place, ...button };
}

/** «سائق موثّق في محافظة نابلس»: whom the message is for, in the answers. */
async function groupName({ target, audience, governorate, areas }) {
  const where = await placesText({ governorate, areas });
  return `${[BROADCAST_AUDIENCES[target].label, BROADCAST_GROUPS[audience].label].filter(Boolean).join(' ')}${where ? ` في ${where}` : ''}`;
}

/**
 * Sends the message to whoever it is for at this moment. [fields]: target,
 * what readForm gives, and image; [id]: chosen before by the scheduler, whose
 * second try goes on with the same message. How it ended: { count, message }
 * with count 0 when nobody is in the group, and gone when it was taken back
 * meanwhile.
 */
async function sendToGroup(io, fields, { id, beat, waitForPhones } = {}) {
  const { target, audience, governorate, areas, title, body, image = '', link = '', buttonLabel = '' } = fields;
  const users = await accountsIn(target, audience, { governorate, areas });
  let message = id ? await BroadcastMessage.findById(id).lean() : null;
  if (!message) {
    if (users.length === 0) return { count: 0 };
    message = (await BroadcastMessage.create({
      ...(id ? { _id: id } : {}),
      target, audience, governorate, areas, title, body, image, link, buttonLabel,
      recipientCount: users.length,
      textVersion: 1,
      readsCounted: true,
    })).toObject();
  }
  const reachedAll = await deliver(io, users, message, { beat, waitForPhones });
  return { count: users.length, message, gone: !reachedAll };
}

module.exports = { groupName, readForm, readText, sendToGroup };
