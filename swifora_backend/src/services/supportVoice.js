// Who the owner speaks as in a support conversation (the owner, 2026-12-21),
// chosen above each conversation in the dashboard:
//   staff   «موظفات»: a name from the list, by turn, one per conversation;
//           it stays until «تم الحل», then the next conversation gets the next.
//   manager «المدير · فريق سويفورا».
//   ai      «ميرنا · مساعدة ذكاء اصطناعي» (the owner writes it until the
//           automatic AI reply exists).
// The names and titles are the owner's (services/supportNames.js); an open
// conversation keeps those it began with, whatever he changes meanwhile.
// Each line keeps the name it was sent with. Staff accounts are not touched:
// their lines carry their own account name (services/supportSignature.js).
const Counter = require('../models/Counter');
const SupportVoice = require('../models/SupportVoice');
const { DEFAULT, namesFrom, supportNames } = require('./supportNames');

const MODES = Object.freeze(['staff', 'manager', 'ai']);
// What a conversation opened before the names could be changed goes by.
const USUAL = namesFrom(DEFAULT);

/** The next of [names], by turn across all conversations. */
async function nextStaffName(names) {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'supportStaffName' },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  return names[(counter.seq - 1) % names.length];
}

/** [userId]'s open conversation's voice, made («موظفات», next name) if none. */
async function voiceFor(userId) {
  const found = await SupportVoice.findOne({ userId }).lean();
  if (found) return found;
  const { names, titles } = await supportNames();
  const staffName = await nextStaffName(names);
  try {
    return (await SupportVoice.create({ userId, mode: 'staff', staffName, titles })).toObject();
  } catch (err) {
    // Two first opens at once: the other one made it.
    if (err?.code === 11000) return SupportVoice.findOne({ userId }).lean();
    throw err;
  }
}

/** The signature a line in that voice carries ({ title, name }). */
function signatureOfVoice(voice) {
  const { staffTitle, manager, ai } = voice?.titles || USUAL.titles;
  if (voice?.mode === 'manager') return { ...manager };
  if (voice?.mode === 'ai') return { ...ai };
  return { title: staffTitle, name: voice?.staffName || USUAL.names[0] };
}

/** Sets the voice of [userId]'s open conversation; the staff name stays. */
async function setVoiceMode(userId, mode) {
  if (!MODES.includes(mode)) return null;
  await voiceFor(userId);
  return SupportVoice.findOneAndUpdate({ userId }, { $set: { mode } }, { new: true }).lean();
}

/** «تم الحل»: the next conversation starts again with the next name. */
async function endVoice(userId) {
  await SupportVoice.deleteOne({ userId });
}

/** What the dashboard shows above the conversation. */
function voiceView(voice) {
  return { mode: voice.mode, staffName: voice.staffName, signature: signatureOfVoice(voice) };
}

module.exports = { MODES, endVoice, setVoiceMode, signatureOfVoice, voiceFor, voiceView };
