const mongoose = require('mongoose');

// One kind of server error, however many times it happened (المزيد ←
// الأعطال, services/serverProblems.js). Nothing about people: no request
// body, no account, no id, and its text is scrubbed before it is kept. It
// goes away by itself a month after the last time, and there are never more
// than services/serverProblems.js MAX_GROUPS of them.
const KEEP_DAYS = 30;

const serverProblemSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  // What went wrong, as one of the kinds the page has words for.
  category: { type: String, required: true },
  // Where, in words («طلبات التوصيل»), and the route or job itself.
  where: { type: String, default: '' },
  route: { type: String, default: '' },
  // For the programmer: the error's name, the file and line, the scrubbed text.
  name: { type: String, default: '' },
  place: { type: String, default: '' },
  detail: { type: String, default: '' },
  count: { type: Number, default: 0 },
  firstAt: { type: Date, required: true },
  lastAt: { type: Date, required: true },
  // «حلّيتها»: hidden while nothing happened after it.
  solvedAt: { type: Date, default: null },
});

serverProblemSchema.index({ lastAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model('ServerProblem', serverProblemSchema);
module.exports.KEEP_DAYS = KEEP_DAYS;
