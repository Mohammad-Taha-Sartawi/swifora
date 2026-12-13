// The customer's search for a store by name: the typed words, safe in a
// regular expression, with the Arabic letters people write either way
// matching each other (أحمد / احمد, حلويات الزهرة / الزهره, مستشفى /
// مستشفي). Only these letter groups; nothing else is loosened. The same
// rule finds drivers and customers by name (services/accountSearch.js).
const { looseNamePattern } = require('./accountSearch');

const SEARCH_MIN = 2;

/** The pattern (for $regex, case-insensitive) that finds [text] in a name. */
const storeNamePattern = looseNamePattern;

/** Whether [text] is long enough to search with (letters, not bytes). */
function isSearchLongEnough(text) {
  return [...String(text).trim()].length >= SEARCH_MIN;
}

module.exports = { SEARCH_MIN, storeNamePattern, isSearchLongEnough };
