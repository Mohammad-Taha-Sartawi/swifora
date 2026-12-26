// Copy anything the admin needs to paste elsewhere (the owner, 2026-12-16):
// every ID, phone number, email, payment or confirmation code, order or
// invoice number, and the name next to them, wherever the dashboard shows
// it. A small copy mark follows each one; pressing it copies that value only.
// A mark, not the text itself, copies, so a row or a card that opens on a
// click still opens. Values already followed by a «نسخ» button are left as
// they are. The page is watched, so lines drawn later get their marks too.
(function copyableValues() {
  if (typeof MutationObserver !== 'function') return;

  // Where values are never marked: form fields, scripts, the marks.
  const SKIP = 'input, textarea, select, option, script, style, svg, [contenteditable="true"], .copy-value, .copy-mark, [data-copy-text]';
  // Rows and cards about one person or store: their first bold line is the name.
  const NAME_ROWS = 'tr, li, .chat-header, .acct-head, .global-search-item, .archive-item, .dacc-row, .order-offer-row, .follow-up-item, .staff-request-head, .doc-item';
  // Elements that hold a name and nothing else.
  const NAMES = '.conv-name, .acct-name, .dacc-name, .acct-device-account';
  // Codes shown whole (payment codes, a staff member's first password).
  // An order's short number too (quick-access.js quickOrderNumber).
  // A rep's code too (reps.js).
  const WHOLE = '.qa-order, .payment-code-value, .store-billing-code, .staff-temp-password code, .rep-code-text';

  // «12095 / 50000» under a text box: how many letters, not a number to copy.
  const LETTER_COUNT = /^\s*[\d,]+ \/ [\d,]+\s*$/;

  // One value in a text: [regex, the part to copy (group), kind for the label].
  const PATTERNS = [
    // A name followed by its ID: «دانيا حسين ID 744887911506».
    // At most four words before the ID.
    { re: /([؀-ۿA-Za-z][؀-ۿA-Za-z'.\-]*(?: [؀-ۿA-Za-z'.\-]+){0,3})(\s+)(ID\s*)(\d{4,})/u, kind: 'name-id' },
    { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/, kind: 'الإيميل' },
    { re: /\bID\s*#?(\d{4,})/, kind: 'ID', group: 1 },
    { re: /(?:\+|00)?97[02][\s-]?5\d(?:[\s-]?\d){7}|\b05\d(?:[\s-]?\d){7}\b/, kind: 'الرقم' },
    { re: /\b[A-Z]{2,6}-\d{3,}\b/, kind: 'الرمز' },
    { re: /#([0-9a-f]{6,24}|\d{4,})\b/i, kind: 'الرقم', group: 1 },
    // Not the digits inside an order's number («1dc09132»).
    { re: /(?<![\da-f.,:/\-])\d{5,}(?![\da-f.,:/\-])/i, kind: 'الرقم' },
  ];

  function firstMatch(text) {
    let best = null;
    for (const pattern of PATTERNS) {
      const match = pattern.re.exec(text);
      if (match && (!best || match.index < best.match.index)) best = { pattern, match };
    }
    return best;
  }

  function mark(value, label) {
    const button = document.createElement('span');
    button.className = 'copy-mark';
    button.setAttribute('role', 'button');
    button.setAttribute('tabindex', '0');
    button.dataset.copyValue = value;
    button.setAttribute('aria-label', `نسخ ${label}`);
    button.title = `نسخ ${label}`;
    button.innerHTML = '<i class="fas fa-copy" aria-hidden="true"></i>';
    return button;
  }

  function wrapped(text, value, label) {
    const span = document.createElement('span');
    span.className = 'copy-value';
    span.textContent = text;
    span.append(mark(value, label));
    return span;
  }

  // The pieces of one text node: plain text and marked values.
  function pieces(text) {
    const out = [];
    if (LETTER_COUNT.test(text)) return out;
    let rest = text;
    for (let guard = 0; rest && guard < 20; guard += 1) {
      const found = firstMatch(rest);
      if (!found) break;
      const { pattern, match } = found;
      if (match.index > 0) out.push(document.createTextNode(rest.slice(0, match.index)));
      if (pattern.kind === 'name-id') {
        const [, name, space, idLabel, id] = match;
        out.push(wrapped(name, name.trim(), 'الاسم'), document.createTextNode(space + idLabel), wrapped(id, id, 'ID'));
      } else if (pattern.group) {
        const whole = match[0];
        const value = match[pattern.group];
        const at = whole.indexOf(value);
        if (at > 0) out.push(document.createTextNode(whole.slice(0, at)));
        out.push(wrapped(value, value, pattern.kind));
        if (at + value.length < whole.length) out.push(document.createTextNode(whole.slice(at + value.length)));
      } else {
        const value = pattern.kind === 'الرقم' ? match[0].replace(/[\s-]/g, '') : match[0];
        out.push(wrapped(match[0], value, pattern.kind));
      }
      rest = rest.slice(match.index + match[0].length);
    }
    if (out.length && rest) out.push(document.createTextNode(rest));
    return out;
  }

  // The name of the person or store a row or card is about: its first bold
  // line, when the row also shows a marked value and the line is a name.
  function markRowName(value) {
    const row = value.closest(NAME_ROWS);
    if (!row) return;
    markName(row.querySelector(NAMES) || row.querySelector('strong, td:first-child'));
  }

  function markName(name) {
    // Once marked, the name holds its mark (an element): left alone.
    if (!name || name.closest(SKIP) || name.querySelector('*')) return;
    const text = name.textContent.trim();
    if (!text || text.length > 60 || /[\d:]/.test(text) || !/[؀-ۿA-Za-z]/.test(text)) return;
    name.append(mark(text, 'الاسم'));
  }

  // «الاسم الكامل» lines of a card (a label and its value).
  function markLabelledNames(element) {
    element.querySelectorAll('.row').forEach((row) => {
      const label = row.querySelector(':scope > .label');
      const value = row.querySelector(':scope > .value');
      if (!label || !value || value.querySelector('.copy-mark') || !/اسم/.test(label.textContent)) return;
      const text = [...value.childNodes].filter((node) => node instanceof Text).map((node) => node.nodeValue).join('').trim();
      if (text && !/\d/.test(text)) value.append(mark(text, 'الاسم'));
    });
  }

  function markWhole(element) {
    if (element.nextElementSibling?.classList.contains('copy-mark') || element.closest('[data-copy-text]')) return;
    const text = element.textContent.trim();
    if (text) element.after(mark(text, element.dataset.copyName || (element.matches('.qa-order') ? 'رقم الطلب' : 'الرمز')));
  }

  function scan(node) {
    if (!(node instanceof Element) && !(node instanceof Text)) return;
    const host = node instanceof Element ? node : node.parentElement;
    if (!host || host.closest(SKIP)) return;
    if (node instanceof Element) node.querySelectorAll(WHOLE).forEach(markWhole);
    if (node instanceof Element && node.matches(WHOLE)) markWhole(node);
    if (node instanceof Element) markLabelledNames(node.parentElement || node);
    if (node instanceof Element) node.querySelectorAll(NAMES).forEach(markName);
    if (node instanceof Element && node.matches(NAMES)) markName(node);

    const texts = [];
    if (node instanceof Text) texts.push(node);
    else {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
        acceptNode: (text) => (!text.parentElement || text.parentElement.closest(SKIP) || text.parentElement.closest(WHOLE)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT),
      });
      for (let text = walker.nextNode(); text; text = walker.nextNode()) texts.push(text);
    }
    texts.forEach((text) => {
      // A value already followed by its own «نسخ» button is left alone.
      if (text.parentElement?.parentElement?.querySelector(':scope > [data-copy-text]')) return;
      const parts = pieces(text.nodeValue || '');
      if (!parts.length) return;
      const parent = text.parentNode;
      parts.forEach((part) => parent.insertBefore(part, text));
      parent.removeChild(text);
      parts.forEach((part) => { if (part instanceof Element) markRowName(part); });
    });
  }

  // New and changed lines, a frame after they are drawn.
  let pending = new Set();
  let scheduled = false;
  function flush() {
    scheduled = false;
    const nodes = pending;
    pending = new Set();
    nodes.forEach((node) => { if (node.isConnected) scan(node); });
  }
  const observer = new MutationObserver((records) => {
    records.forEach((record) => {
      if (record.type === 'characterData') pending.add(record.target);
      record.addedNodes.forEach((node) => pending.add(node));
    });
    if (!scheduled && pending.size) {
      scheduled = true;
      requestAnimationFrame(flush);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  scan(document.body);

  async function copy(button) {
    const value = button.dataset.copyValue || '';
    try {
      await navigator.clipboard.writeText(value);
      button.classList.add('copied');
      button.innerHTML = '<i class="fas fa-check" aria-hidden="true"></i>';
      setTimeout(() => {
        button.classList.remove('copied');
        button.innerHTML = '<i class="fas fa-copy" aria-hidden="true"></i>';
      }, 1200);
    } catch (_) {
      if (typeof adminAlert === 'function') adminAlert(value);
    }
  }

  // The mark copies; the row or card under it does not react.
  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('.copy-mark') : null;
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    copy(button);
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const button = event.target instanceof Element ? event.target.closest('.copy-mark') : null;
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    copy(button);
  }, true);
})();
