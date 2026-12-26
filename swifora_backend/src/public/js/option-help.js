// «؟» on every option (the owner, 2026-12-26: «لكل خيار اشارة ينضغط عليها
// تعطيك مثال ماذا يفعل هذا الخيار ان اطفأته او شغلته»): a small window that
// says what the option is, an example of it on and off (or higher and
// lower), who feels it, and the options it goes with.
//
// The words are in help-*.js, loaded before this file. Each one calls
// addOptionHelp({ key: entry }) and a key is:
//   'store-pickup'      a page: its tile and the title of its window
//   '#offerMinPrice'    a field, switch, tick box or heading, by its id
//   '[data-x="y"]'      the same, by a selector (every match gets one)
//   'any-other-name'    a place marked data-help-part="name", in the page or in
//                       what a script draws later
// An entry:
//   name      its title (a page and a field have their own)
//   what      one or two sentences: what it is
//   on, off   what happens when it is on / off, as an example
//   more, less   the same for a number: raised / lowered
//                (onTitle, moreTitle...: another heading for that box)
//   example   any other example
//   list      [[name, meaning], ...]: the words, buttons or states in one place
//   note      what to be careful about
//   who       who feels it: ['الزبائن', 'السائقين', 'المتاجر', 'فريقك']
//   linked    pages it goes with (shown only if this account may open them)
// Uses main.js: adminCanOpenPage, navigateTo, pageNameOf.
(function optionHelp() {
  const entries = window.optionHelpEntries || {};
  const CASES = Object.freeze([
    ['example', 'example', 'fa-lightbulb', 'مثال'],
    ['on', 'on', 'fa-circle-check', 'إذا شغّلته'],
    ['off', 'off', 'fa-circle-xmark', 'إذا طفّيته'],
    ['more', 'on', 'fa-arrow-up', 'إذا زدته'],
    ['less', 'off', 'fa-arrow-down', 'إذا نقّصته'],
    ['note', 'note', 'fa-triangle-exclamation', 'انتبه'],
  ]);

  const el = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const node = el('i', `fas ${name}`);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  const isPage = (key) => Boolean(document.querySelector(`.subject-tab[data-page="${CSS.escape(key)}"], [data-subject-action="${CSS.escape(key)}"]`));
  const mayOpen = (page) => isPage(page) && adminCanOpenPage(page);
  const pageLabel = (page) => document.querySelector(`[data-subject-action="${CSS.escape(page)}"] .option-tile-name`)?.textContent.trim() || pageNameOf(page);

  function mark(key, name) {
    const button = el('button', 'help-mark', '؟');
    button.type = 'button';
    button.dataset.help = key;
    button.setAttribute('aria-label', name ? `شو يعني «${name}»؟` : 'شو يعني هالخيار؟');
    button.title = 'شو يعني؟';
    return button;
  }

  /** The words of a heading, label or button, without its mark. */
  function wordsOf(element) {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('input, select, textarea, .help-mark, .required, .required-mark, small').forEach((node) => node.remove());
    return copy.textContent.replace(/\s+/g, ' ').replace(/[:*]/g, '').trim();
  }

  // ---- the window ----
  const overlay = el('div', 'modal-overlay help-window');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'optionHelpTitle');
  const box = el('div', 'modal-box help-box');
  const body = el('div', 'help-body');
  const done = el('button', 'help-done', 'فهمت');
  done.type = 'button';
  done.dataset.quickCloseBtn = '';
  box.append(body, done);
  overlay.append(box);
  document.body.append(overlay);
  let openedFrom = null;

  function close() {
    overlay.classList.remove('show');
    if (openedFrom?.isConnected) openedFrom.focus();
    openedFrom = null;
  }
  done.addEventListener('click', close);

  function goTo(page) {
    openedFrom = null;
    close();
    navigateTo(page);
  }

  function chips(title, items) {
    const row = el('div', 'help-chips');
    row.append(...items);
    return [el('h3', '', title), row];
  }

  /** [keys]: one option, or an option's parts (each with its own words). */
  function show(keys, name, from) {
    const known = keys.filter((key) => entries[key]);
    if (!known.length) return;
    const several = keys.length > 1;
    const entry = several ? {} : entries[known[0]];
    const title = el('h2', '', name || entry.name || pageLabel(keys[0]));
    title.id = 'optionHelpTitle';
    body.replaceChildren(title);
    if (several) {
      body.append(el('p', '', 'هالخيار جوّاه أكثر من جزء. اكبس على أي جزء بتشوف شرحه ومثال عليه:'));
      for (const key of known) {
        const part = el('button', 'help-part');
        part.type = 'button';
        part.append(el('strong', '', pageLabel(key)), el('span', '', entries[key].what));
        part.addEventListener('click', () => show([key], pageLabel(key), from));
        body.append(part);
      }
    } else {
      body.append(el('p', '', entry.what));
      if (entry.list?.length) {
        const list = el('dl', 'help-list');
        for (const [word, meaning] of entry.list) list.append(el('dt', '', word), el('dd', '', meaning));
        body.append(list);
      }
      for (const [field, tone, sign, label] of CASES) {
        if (!entry[field]) continue;
        const card = el('div', `help-case ${tone}`);
        const head = el('strong');
        head.append(icon(sign), ` ${entry[`${field}Title`] || label}`);
        card.append(head, el('span', '', entry[field]));
        body.append(card);
      }
      if (entry.who?.length) body.append(...chips('بيأثّر على مين؟', entry.who.map((who) => el('span', 'help-chip', who))));
      const linked = (entry.linked || []).filter(mayOpen);
      if (linked.length) {
        body.append(...chips('مربوط مع', linked.map((page) => {
          const chip = el('button', 'help-chip help-link', pageLabel(page));
          chip.type = 'button';
          chip.addEventListener('click', () => goTo(page));
          return chip;
        })));
      }
    }
    // «افتح»: only from a tile, where the option is not on the screen yet.
    const tile = from?.closest('.option-cell');
    if (tile && mayOpen(keys[0])) {
      const go = el('button', 'help-go', 'افتح هالخيار');
      go.type = 'button';
      go.addEventListener('click', () => goTo(keys[0]));
      body.append(go);
    }
    openedFrom = from;
    if (overlay.classList.contains('show')) window.popupToTop?.(overlay);
    overlay.classList.add('show');
    box.scrollTop = 0;
    done.focus({ preventScroll: true });
  }

  // Before anything under it: a mark may sit on a row that opens a file.
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('.help-mark');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.dataset.help === '@tab') {
      const tab = button.closest('.subject-head')?.querySelector('.subject-tab[aria-selected="true"]');
      if (tab) show([tab.dataset.page], pageLabel(tab.dataset.page), button);
      return;
    }
    const keys = button.dataset.help.split(' ');
    show(keys, button.dataset.helpName || '', button);
  }, true);

  // ---- where the marks go ----
  function beside(target, key) {
    const input = target.matches('input, select, textarea');
    const label = input
      ? document.querySelector(`label[for="${CSS.escape(target.id)}"]`) || target.closest('label') || target.parentElement.querySelector(':scope > label')
      : target;
    // A list with no written label (a filter): the mark stands beside it.
    const words = entries[key].name || (label ? wordsOf(label) : '');
    const button = mark(key, words);
    button.dataset.helpName = words;
    if (!label) {
      const row = el('div', 'help-row help-filter');
      target.before(row);
      row.append(target, button);
      return;
    }
    // The big switches: between the words and the switch.
    if (label.matches('.feature-switch')) {
      const title = document.getElementById(label.getAttribute('aria-labelledby')?.split(' ')[0]);
      button.dataset.helpName = entries[key].name || title?.textContent.trim() || '';
      label.before(button);
      return;
    }
    if (label.matches('h1, h2, h3, h4, h5, .order-section-title, legend, strong, summary, p, span, th')) {
      // Next to the name itself, before a small note in the same heading.
      const small = label.querySelector(':scope > small');
      if (small) small.before(button, ' ');
      else label.append(' ', button);
      return;
    }
    // A label or a button: its mark stands beside it, not inside it.
    const row = el('div', 'help-row');
    label.before(row);
    row.append(label, button);
  }

  /** The places that name their own words: data-help-part="name". */
  function placeParts() {
    document.querySelectorAll('[data-help-part]:not([data-help-done])').forEach((target) => {
      target.dataset.helpDone = '';
      if (entries[target.dataset.helpPart]) beside(target, target.dataset.helpPart);
    });
  }

  function place() {
    placeParts();
    for (const [key] of Object.entries(entries)) {
      if (!/^[#[.]/.test(key)) continue;
      document.querySelectorAll(key).forEach((target) => beside(target, key));
    }
  }
  place();
  // What the scripts draw later: an account's file, an order, the money.
  new MutationObserver(placeParts).observe(document.body, { childList: true, subtree: true });

}());
