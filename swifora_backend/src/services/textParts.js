'use strict';

// Texts with named parts, written {بهالشكل}: the automatic notices
// (noticeTexts.js) and the emails (emailTexts.js). The owner may move a part
// or leave it out; only the parts of the usual text can be filled.
const PART = /\{([^{}]*)\}/g;

const isMissing = (value) => value === undefined || value === null;

/** The names of the parts written in [texts]. */
function partsIn(...texts) {
  return [...new Set(texts.flatMap((text) => [...text.matchAll(PART)].map((match) => match[1])))];
}

/** [text] with its parts written in; one with nothing to say takes the space before it along. */
function fill(text, parts) {
  return text.replace(/( *)\{([^{}]*)\}/g, (_, space, name) => {
    const value = isMissing(parts[name]) ? '' : String(parts[name]).trim();
    return value ? space + value : '';
  }).trim();
}

const chips = (names) => names.map((name) => `{${name}}`).join('، ');

/** Why texts with parts cannot be saved, or ''. [allowed], [need]: names of parts. */
function partsError(texts, { allowed, need }) {
  const used = partsIn(...texts);
  const unknown = used.filter((name) => !allowed.includes(name));
  if (unknown.length > 0) {
    return `هالجزء مش معروف هون: ${chips(unknown)}. ${allowed.length > 0 ? `استعمل بس: ${chips(allowed)}.` : 'هالنص ما فيه أجزاء.'}`;
  }
  if (texts.some((text) => /[{}]/.test(text.replace(PART, '')))) {
    return 'في قوس { أو } زايد بالنص. اكبس على الجزء من الأزرار بدل ما تكتبه.';
  }
  const left = need.filter((name) => !used.includes(name));
  return left.length > 0 ? `لازم يضل بالنص: ${chips(left)}.` : '';
}

/** What was typed: a line, and a text with at most one empty line in a row. */
const oneLine = (value) => value.replace(/\s+/g, ' ').trim();
const lines = (value) => value.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The parts [names] of [PARTS] ({ name: [label, example, mayBeEmpty] }) for the page's buttons. */
function partViews(PARTS, names, need) {
  return names.map((name) => {
    const [label, example, empty] = PARTS[name];
    return { name, label, example, mayBeEmpty: empty === true, needed: need.includes(name) };
  });
}

module.exports = { fill, isMissing, lines, oneLine, partViews, partsError, partsIn };
