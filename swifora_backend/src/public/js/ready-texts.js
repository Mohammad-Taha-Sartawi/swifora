// The ready reasons and messages the windows of the dashboard offer, as the
// owner keeps them on «الأسباب والرسائل الجاهزة» (ready-texts-page.js; the
// server: services/readyTexts.js). They come with the page; one that has
// been open for a while asks for them again, for the next window.
// Uses main.js: adminFetch.
const READY_TEXTS_FRESH_MS = 60 * 1000;
let readyTextLists = JSON.parse(document.body.dataset.readyTexts || '{}');
let readyTextsAt = Date.now();

function setReadyTexts(lists) {
  readyTextLists = lists;
  readyTextsAt = Date.now();
}

/** [{ id, label, text }] of the list [key], in the owner's order. */
function readyTexts(key) {
  if (Date.now() - readyTextsAt > READY_TEXTS_FRESH_MS) {
    readyTextsAt = Date.now();
    adminFetch('/admin/ready-texts')
      .then((res) => res.json())
      .then((data) => { if (data.success) setReadyTexts(data.lists); })
      .catch(() => {}); // the ones there are still good
  }
  return readyTextLists[key] || [];
}

/** [text] with its {parts} written in; an empty one takes the space before it along. */
function fillReadyText(text, parts) {
  return text.replace(/( *)\{([^{}]*)\}/g, (_, space, name) => (parts[name] ? space + parts[name] : '')).trim();
}

/** The reasons of [key] as buttons that write in [input]; null for an empty list. [fits](item): only those. */
function readyReasonButtons(key, input, fits = () => true) {
  const reasons = readyTexts(key).filter(fits);
  if (reasons.length === 0) return null;
  const row = document.createElement('div');
  row.className = 'freeze-chips ready-reasons';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'أسباب جاهزة');
  const mark = () => [...row.children].forEach((button, index) => {
    button.setAttribute('aria-pressed', String(input.value.trim() === reasons[index].text));
  });
  for (const { label, text } of reasons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'freeze-chip';
    button.textContent = label;
    button.addEventListener('click', () => {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    });
    row.append(button);
  }
  input.addEventListener('input', mark);
  mark();
  return row;
}
