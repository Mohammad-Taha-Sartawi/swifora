// The owner's texts, each kind a page of its own: the automatic notices
// («الإشعارات التلقائية») and the emails («نصوص الإيميلات»). A list by who gets them, searched and filtered;
// each opens in a window with its parts as buttons and how it will look.
// The server (routes/adminTexts.js) checks what is typed and says what is
// wrong. Uses main.js: adminFetch, adminConfirm, showPopup, closeListModal.
(function textSettings() {
  const pages = {}; // kind -> what its page got from the server, and its filters

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const node = el('i', `fas ${name}`);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  const button = (className, text, onClick) => {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  };

  /** [text] with each part's example written in, as the person would read it. */
  function example(text, parts) {
    const values = Object.fromEntries(parts.map((part) => [part.name, part.example]));
    return text.replace(/( *)\{([^{}]*)\}/g, (_, space, name) => (values[name] ? space + values[name] : `${space}{${name}}`)).trim();
  }

  // ---- The list ------------------------------------------------------------------
  const FILTERS = [
    ['all', 'الكل', () => true],
    ['changed', 'غيّرت كلامها', (entry) => entry.changed],
    ['off', 'رنّتها مطفية', (entry) => entry.off],
  ];

  function badges(entry) {
    const row = el('span', 'text-entry-badges');
    const add = (className, name, text) => {
      const badge = el('span', `text-badge ${className}`);
      badge.append(icon(name), ` ${text}`);
      row.append(badge);
    };
    if (entry.locked) add('locked', 'fa-lock', 'مهم');
    if (entry.only === 'push') add('', 'fa-mobile-screen', 'رنّة بس');
    if (entry.only === 'app') add('', 'fa-list', 'بالتطبيق بس، بدون رنّة');
    if (entry.secret) add('locked', 'fa-lock', 'فيه رمز أو رابط');
    if (entry.off) add('off', 'fa-bell-slash', 'رنّته مطفية');
    if (entry.changed) add('changed', 'fa-pen', 'معدّل');
    return row;
  }

  function entryRow(kind, entry) {
    const row = button('text-entry', undefined, () => openEditor(kind, entry.key));
    const text = el('span', 'text-entry-text');
    text.append(el('strong', '', entry.when), el('span', 'text-entry-example', `${example(entry.title, entry.parts)}: ${example(entry.body, entry.parts)}`));
    row.append(text, badges(entry));
    return row;
  }

  function renderList(kind) {
    const state = pages[kind];
    const query = state.query.trim();
    const shown = state.entries.filter((entry) => FILTERS.find(([id]) => id === state.filter)[2](entry)
      && (!state.group || entry.who === state.group)
      && (!query || `${entry.when} ${example(entry.title, entry.parts)} ${example(entry.body, entry.parts)}`.includes(query)));
    state.list.replaceChildren();
    for (const [who, name] of Object.entries(state.groups)) {
      const rows = shown.filter((entry) => entry.who === who);
      if (rows.length === 0) continue;
      const section = el('section', 'text-group');
      section.append(el('h3', '', `${name} (${rows.length})`), ...rows.map((entry) => entryRow(kind, entry)));
      state.list.append(section);
    }
    if (shown.length === 0) state.list.append(el('p', 'text-empty', 'ما في إشي بهالبحث.'));
  }

  /** A row of choices, one pressed: [[value, name]]. */
  function choices(label, items, chosen, pick) {
    const row = el('div', 'freeze-chips');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    for (const [value, name] of items) {
      const chip = button('freeze-chip', name, () => {
        [...row.children].forEach((other) => other.setAttribute('aria-pressed', String(other === chip)));
        pick(value);
      });
      chip.setAttribute('aria-pressed', String(value === chosen));
      row.append(chip);
    }
    return row;
  }

  function renderPage(kind, box) {
    const state = pages[kind];
    const search = el('input', 'text-search');
    search.type = 'search';
    search.placeholder = 'ابحث بالكلام...';
    search.setAttribute('aria-label', 'ابحث بالنصوص');
    search.addEventListener('input', () => { state.query = search.value; renderList(kind); });
    state.list = el('div', 'text-list');
    const canBeOff = state.entries.some((entry) => 'off' in entry);
    box.replaceChildren(
      search,
      choices('لمين', [['', 'الكل'], ...Object.entries(state.groups).map(([who, name]) => [who, name.split(' (')[0]])], '', (who) => { state.group = who; renderList(kind); }),
      choices('شو تغيّر', FILTERS.filter(([id]) => canBeOff || id !== 'off').map(([id, name]) => [id, name]), 'all', (id) => { state.filter = id; renderList(kind); }),
      state.list,
    );
    renderList(kind);
  }

  async function load(section) {
    const kind = section.dataset.texts;
    const box = section.querySelector('.text-settings-body');
    box.replaceChildren(el('p', 'text-empty', 'جاري التحميل...'));
    try {
      const res = await adminFetch(`/admin/texts/${kind}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error('load');
      pages[kind] = { ...data, query: '', filter: 'all', group: '' };
      renderPage(kind, box);
    } catch (_) {
      box.replaceChildren(el('p', 'text-empty', 'ما قدرنا نحمّل النصوص. سكّر الشاشة وافتحها من جديد.'));
    }
  }

  // ---- One text -----------------------------------------------------------------
  function openEditor(kind, key) {
    const state = pages[kind];
    const entry = state.entries.find((item) => item.key === key);
    document.getElementById('listModalTitle').textContent = entry.when;
    document.getElementById('listModalSub').textContent = state.groups[entry.who];

    const form = el('form', 'freeze-form text-editor');
    form.noValidate = true;
    const title = el('input', 'admin-dialog-input');
    title.type = 'text';
    title.id = 'textEditorTitle';
    title.maxLength = state.titleMax;
    title.value = entry.title;
    const body = el('textarea', 'admin-dialog-input');
    body.id = 'textEditorBody';
    body.rows = state.bodyMax > 1000 ? 12 : 5;
    body.maxLength = state.bodyMax;
    body.value = entry.body;
    const label = (text, input) => {
      const node = el('label', 'freeze-label', text);
      node.htmlFor = input.id;
      return node;
    };

    const previewTitle = el('strong');
    const previewBody = el('p');
    const preview = el('div', 'freeze-preview text-preview');
    preview.append(el('span', 'freeze-label', 'هيك بيوصل (أرقام وأسماء للمثال)'), previewTitle, previewBody);
    const error = el('p', 'form-error');
    error.setAttribute('role', 'alert');
    const said = el('p', 'freeze-hint');
    said.setAttribute('role', 'status');
    const sync = () => {
      previewTitle.textContent = example(title.value, entry.parts);
      previewBody.textContent = example(body.value, entry.parts);
      error.textContent = '';
      said.textContent = '';
    };

    // A part goes where the writing stopped, in the box used last.
    let box = body;
    for (const input of [title, body]) {
      input.addEventListener('focus', () => { box = input; });
      input.addEventListener('input', sync);
    }
    const parts = el('div', 'text-parts');
    if (entry.parts.length > 0) {
      parts.append(el('span', 'freeze-label', 'أجزاء بتتعبّى لحالها. اكبس عليها لتنحط بالنص:'));
      for (const part of entry.parts) {
        const chip = button(`freeze-chip${part.needed ? ' needed' : ''}`, `{${part.name}}`, () => {
          const start = box.selectionStart ?? box.value.length;
          box.setRangeText(`{${part.name}}`, start, box.selectionEnd ?? start, 'end');
          box.focus();
          box.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const row = el('div', 'text-part');
        row.append(chip, el('small', '', `${part.label}${part.needed ? ' (لازم يضل)' : ''}${part.mayBeEmpty ? ' (أحياناً فاضي)' : ''}`));
        parts.append(row);
      }
    }

    let off = null;
    if ('off' in entry && !entry.locked && entry.only !== 'app') {
      off = el('input');
      off.type = 'checkbox';
      off.checked = entry.off;
    }
    const offRow = el('label', 'admin-dialog-check');
    if (off) {
      offRow.append(off, entry.only === 'push'
        ? 'طفّي رنّة الجوال (ما إله سطر بصفحة الإشعارات؛ الرسالة نفسها بتضل بالمحادثة)'
        : 'طفّي رنّة الجوال (السطر بصفحة الإشعارات بالتطبيق بيضل ينكتب)');
    } else if (entry.locked) offRow.append(icon('fa-lock'), 'إشعار مهم: بتغيّر كلامه بس ما بينطفي.');

    const actions = el('div', 'freeze-actions');
    const save = el('button', 'action-btn success', 'احفظ');
    save.type = 'submit';
    const send = async (payload) => {
      save.disabled = true;
      try {
        const res = await adminFetch(`/admin/texts/${kind}/${encodeURIComponent(key)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, version: state.version }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.message);
        state.version = data.version;
        Object.assign(entry, data.entry);
        renderList(kind);
        closeListModal();
      } catch (problem) {
        error.textContent = problem.message || 'ما انحفظ. تأكد من الإنترنت وجرّب كمان مرة.';
        // Closing still asks about what was typed.
        document.getElementById('listModal').dataset.dirty = '1';
      } finally {
        save.disabled = false;
      }
    };
    actions.append(save);
    if (state.canTry) {
      const trial = button('action-btn', 'ابعت تجربة لإيميلي', async () => {
        trial.disabled = true;
        said.textContent = 'عم تنبعت...';
        error.textContent = '';
        try {
          const res = await adminFetch(`/admin/texts/${kind}/${encodeURIComponent(key)}/try`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: title.value, body: body.value }),
          });
          const data = await res.json().catch(() => ({}));
          said.textContent = data.success ? data.message : '';
          error.textContent = data.success ? '' : data.message || 'ما انبعت الإيميل. جرّب كمان شوي.';
        } catch (_) {
          said.textContent = '';
          error.textContent = 'ما في اتصال بالسيرفر. جرّب كمان مرة.';
        } finally {
          trial.disabled = false;
        }
      });
      actions.append(trial);
    }
    if (entry.changed || entry.off) {
      actions.append(button('action-btn', 'رجّع الأصلي', async () => {
        if (await adminConfirm(`بدك ترجّع الأصلي؟\n${example(entry.original.title, entry.parts)}\n${example(entry.original.body, entry.parts)}`)) send({ reset: true });
      }));
    }
    form.append(label(state.titleName || 'العنوان', title), title, label('النص', body), body, parts);
    if (entry.note) form.append(el('p', 'freeze-hint', entry.note));
    form.append(preview, offRow, error, said, actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      send({ title: title.value, body: body.value, ...(off ? { off: off.checked } : {}) });
    });
    sync();
    document.getElementById('listModalContent').replaceChildren(form);
    showPopup(document.getElementById('listModal'));
  }

  document.addEventListener('admin:page-open', (event) => {
    const section = document.getElementById(`page-${event.detail?.page}`);
    if (section?.dataset.texts) load(section);
  });
}());
