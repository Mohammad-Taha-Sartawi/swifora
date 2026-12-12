// The customer's search for a store by name: the typed words, safe in a
// regular expression, with the Arabic letters people write either way
// matching each other (أحمد / احمد, حلويات الزهرة / الزهره, مستشفى /
// مستشفي). Only these letter groups; nothing else is loosened.
const { escapeRegex } = require('./accountSearch');

const SEARCH_MIN = 2;
const LETTER_GROUPS = ['اأإآ', 'ةه', 'ىي'];

/** The pattern (for $regex, case-insensitive) that finds [text] in a name. */
function storeNamePattern(text) {
  return [...escapeRegex(String(text))]
    .map((letter) => {
      const group = LETTER_GROUPS.find((letters) => letters.includes(letter));
      return group ? `[${group}]` : letter;
    })
    .join('');
}

/** Whether [text] is long enough to search with (letters, not bytes). */
function isSearchLongEnough(text) {
  return [...String(text).trim()].length >= SEARCH_MIN;
}

module.exports = { SEARCH_MIN, storeNamePattern, isSearchLongEnough };
