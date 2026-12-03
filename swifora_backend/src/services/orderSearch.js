// The search box of the dashboard's orders page (adminOrders.js GET /?q=).
// An order is found by what the admin has at hand:
//
// - the order's full database id (24 characters), or its short number as
//   the dashboard shows it: the last 8 characters of the id ("#1a2b3c4d");
// - the short account number (User.publicId) of its customer or driver,
//   "ID 12345" also works;
// - a phone number: the order's contact phone, or a number on the
//   customer's or driver's account, written any way (0599 123 456,
//   +970599123456, 00972-599-123-456, Arabic digits...);
// - text in the order's description (as before).
//
// The text is never turned into a pattern of its own: it is escaped, a
// phone number becomes a fixed, anchored pattern of its digits, and the
// accounts looked up are capped, so a crafted query cannot make the
// database slow.
const User = require('../models/User');
const { escapeRegex, phoneCore } = require('./accountSearch');
const { normalizePhoneNumber } = require('./phoneNumbers');

const MAX_QUERY_LENGTH = 100;
// Accounts matched by one ID or phone number (normally one).
const MAX_ACCOUNTS = 50;
const FULL_ID = /^[a-f0-9]{24}$/i;
// The dashboard labels an order with the last 8 characters of its id.
const SHORT_NUMBER_LENGTH = 8;
const SHORT_NUMBER = /^[a-f0-9]{8}$/i;
const SEPARATORS = '[\\s\\-().]*';

/** "#1a2b3c4d", "طلب #1a2b3c4d" -> "1a2b3c4d"; "ID 1234", "id:1234" -> "1234". */
function searchText(raw) {
  const text = String(raw ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  return text
    .replace(/^طلب\s*/, '')
    .replace(/^(?:id\b[\s:#-]*|#\s*)/i, '')
    .trim() || text;
}

/** The order's short number in [text] (lower case), or ''. */
function shortOrderNumber(text) {
  return SHORT_NUMBER.test(text) ? text.toLowerCase() : '';
}

/**
 * An anchored pattern matching a whole mobile number however it was saved
 * (local or international prefix, spaces, dashes...), or null when [text]
 * is not a whole phone number.
 */
function wholePhonePattern(text) {
  const normalized = normalizePhoneNumber(text);
  if (!/^\+?\d+$/.test(normalized)) return null;
  const core = phoneCore(normalized);
  // 599123456: the number without its 0 / +970 / +972 prefix.
  if (core.length < 9 || core.length > 12) return null;
  const digits = core.split('').join(SEPARATORS);
  return `^(?:\\+?97[02]|0)?${SEPARATORS}${digits}$`;
}

/** The short account number in [text], or ''. */
function accountNumber(text) {
  return /^\d{1,50}$/.test(text) ? text : '';
}

/**
 * The MongoDB filter for [raw], or null when there is nothing to search.
 * Looks up the matching customer / driver accounts first (by ID or phone).
 */
async function orderSearchFilter(raw) {
  const query = String(raw ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  if (!query) return null;
  if (FULL_ID.test(query)) return { _id: query.toLowerCase() };

  const text = searchText(query);
  const conditions = [
    // Literal text: "(a+)+$" or "(" must not become a slow or broken
    // regular expression in the database.
    { description: { $regex: escapeRegex(query), $options: 'i' } },
  ];

  const short = shortOrderNumber(text);
  if (short) {
    conditions.push({
      $expr: {
        $eq: [
          { $substrCP: [{ $toString: '$_id' }, 24 - SHORT_NUMBER_LENGTH, SHORT_NUMBER_LENGTH] },
          short,
        ],
      },
    });
  }

  const phone = wholePhonePattern(text);
  if (phone) conditions.push({ phone: { $regex: phone } });

  const accountConditions = [];
  const publicId = accountNumber(text);
  if (publicId) accountConditions.push({ publicId });
  if (phone) {
    accountConditions.push(
      { 'phoneNumbers.number': { $regex: phone } },
      { phone: { $regex: phone } },
    );
  }
  if (accountConditions.length > 0) {
    const accounts = await User.find({
      role: { $in: ['customer', 'provider'] },
      $or: accountConditions,
    })
      .select('_id')
      .limit(MAX_ACCOUNTS)
      .lean();
    const ids = accounts.map((account) => account._id);
    if (ids.length > 0) {
      conditions.push({ customerId: { $in: ids } }, { providerId: { $in: ids } });
    }
  }

  return { $or: conditions };
}

module.exports = {
  MAX_ACCOUNTS,
  SHORT_NUMBER_LENGTH,
  searchText,
  shortOrderNumber,
  wholePhonePattern,
  accountNumber,
  orderSearchFilter,
};
