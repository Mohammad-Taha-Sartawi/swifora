// «ردود جاهزة» in support chats (the owner, 2026-12-17): replies written
// once (the app's Google Play and App Store links, say), picked instead of
// typed again. The ⚡ button beside the reply box opens them: «أرسل» sends
// one as it is (its lines kept), «للمربع» puts it in the box to change it
// first. Only the owner adds, changes or removes them («إدارة الردود»).
// The server: routes/adminApi.js /quick-replies.
// Uses main.js: adminFetch, adminConfirm, sendAdminReply.
(function quickReplies() {
  let replies = null; // [{ id, title, text }], loaded on first open
  let canManage = false;

  async function load() {
    const res = await adminFetch('/admin/api/quick-replies');
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error('load');
    replies = Array.isArray(data.replies) ? data.replies : [];
    canManage = data.canManage === true;
  }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function closePanel() {
    document.getElementById('quickRepliesPanel')?.remove();
    document.getElementById('quickRepliesButton')?.setAttribute('aria-expanded', 'false');
  }

  function renderPanel(panel, query = '') {
    const list = panel.querySelector('.quick-replies-list');
    list.innerHTML = '';
    const q = query.trim();
    const shown = (replies || []).filter((r) => !q || r.title.includes(q) || r.text.includes(q));
    if (!replies.length) {
      list.append(el('p', 'quick-replies-empty', canManage
        ? 'ما في ردود جاهزة بعد. اضغط «إدارة الردود» وأضف أول رد، مثلاً روابط التطبيق.'
        : 'ما في ردود جاهزة بعد. صاحب سويفورا بيضيفها.'));
      return;
    }
    if (!shown.length) {
      list.append(el('p', 'quick-replies-empty', 'ما في رد بهذا الاسم.'));
      return;
    }
    for (const reply of shown) {
      const row = el('div', 'quick-reply');
      const head = el('div', 'quick-reply-title', reply.title);
      const body = el('div', 'quick-reply-text', reply.text);
      const actions = el('div', 'quick-reply-actions');
      const send = el('button', 'quick-reply-send', 'أرسل');
      send.type = 'button';
      send.setAttribute('aria-label', `أرسل «${reply.title}»`);
      send.addEventListener('click', () => {
        closePanel();
        sendAdminReply(reply.text);
      });
      const toBox = el('button', 'quick-reply-edit', 'للمربع');
      toBox.type = 'button';
      toBox.title = 'حطّه بمربع الرد عشان تعدّل عليه قبل ما تبعته';
      toBox.addEventListener('click', () => {
        const input = document.getElementById('adminChatInput');
        closePanel();
        if (!input) return;
        input.value = reply.text.replace(/\s*\n\s*/g, ' ');
        input.focus();
      });
      actions.append(send, toBox);
      row.append(head, body, actions);
      list.append(row);
    }
  }

  async function openPanel(button) {
    if (document.getElementById('quickRepliesPanel')) {
      closePanel();
      return;
    }
    const area = button.closest('.chat-input-area');
    if (!area) return;
    const panel = el('div', 'quick-replies-panel');
    panel.id = 'quickRepliesPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'ردود جاهزة');
    const top = el('div', 'quick-replies-top');
    top.append(el('strong', '', 'ردود جاهزة'));
    const search = el('input', 'quick-replies-search');
    search.type = 'search';
    search.placeholder = 'ابحث بالردود...';
    search.setAttribute('aria-label', 'ابحث بالردود');
    top.append(search);
    const list = el('div', 'quick-replies-list');
    list.append(el('p', 'quick-replies-empty', 'جاري التحميل...'));
    panel.append(top, list);
    area.before(panel);
    button.setAttribute('aria-expanded', 'true');

    try {
      if (!replies) await load();
    } catch (_) {
      list.innerHTML = '';
      list.append(el('p', 'quick-replies-empty', 'تعذّر تحميل الردود. جرّب كمان مرة.'));
      return;
    }
    if (canManage && !panel.querySelector('.quick-replies-manage')) {
      const manage = el('button', 'quick-replies-manage', 'إدارة الردود');
      manage.type = 'button';
      manage.addEventListener('click', () => {
        closePanel();
        openManager();
      });
      panel.append(manage);
    }
    search.addEventListener('input', () => renderPanel(panel, search.value));
    renderPanel(panel);
    search.focus();
  }

  // The owner: add, change and remove the replies.
  function openManager() {
    const overlay = el('div', 'admin-dialog-overlay');
    const box = el('div', 'admin-dialog quick-replies-manager');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'إدارة الردود الجاهزة');
    box.append(el('p', 'admin-dialog-message', 'الردود الجاهزة بمحادثات الدعم. أنت وكل موظف بيرد على الدعم بتقدروا تختاروها بدل الكتابة. إضافتها وتعديلها لك بس.'));

    const list = el('div', 'quick-replies-manager-list');
    const title = el('input', 'admin-dialog-input');
    title.type = 'text';
    title.maxLength = 40;
    title.placeholder = 'اسم قصير للرد، مثلاً: رابط التطبيق';
    title.setAttribute('aria-label', 'اسم الرد');
    const text = el('textarea', 'admin-dialog-input');
    text.maxLength = 2000;
    text.rows = 4;
    text.placeholder = 'نص الرد كما سيصل للمستخدم';
    text.setAttribute('aria-label', 'نص الرد');
    const note = el('p', 'signup-message-note');
    note.setAttribute('role', 'status');
    let editing = null; // the id being changed, or null for a new one

    const actions = el('div', 'admin-dialog-actions');
    const save = el('button', 'admin-dialog-ok', 'أضف الرد');
    save.type = 'button';
    const reset = el('button', 'admin-dialog-cancel', 'رد جديد');
    reset.type = 'button';
    reset.hidden = true;
    const done = el('button', 'admin-dialog-cancel', 'إغلاق');
    done.type = 'button';
    actions.append(save, reset, done);

    function startNew() {
      editing = null;
      title.value = '';
      text.value = '';
      save.textContent = 'أضف الرد';
      reset.hidden = true;
      note.textContent = '';
    }

    function renderList() {
      list.innerHTML = '';
      if (!replies.length) {
        list.append(el('p', 'quick-replies-empty', 'ما في ردود بعد. اكتب أول رد تحت.'));
        return;
      }
      for (const reply of replies) {
        const row = el('div', 'quick-reply');
        row.append(el('div', 'quick-reply-title', reply.title), el('div', 'quick-reply-text', reply.text));
        const rowActions = el('div', 'quick-reply-actions');
        const edit = el('button', 'quick-reply-edit', 'تعديل');
        edit.type = 'button';
        edit.addEventListener('click', () => {
          editing = reply.id;
          title.value = reply.title;
          text.value = reply.text;
          save.textContent = 'احفظ التعديل';
          reset.hidden = false;
          note.textContent = `بتعدّل «${reply.title}».`;
          title.focus();
        });
        const remove = el('button', 'quick-reply-delete', 'حذف');
        remove.type = 'button';
        remove.addEventListener('click', async () => {
          if (!await adminConfirm(`تحذف الرد الجاهز «${reply.title}»؟`)) return;
          try {
            const res = await adminFetch(`/admin/api/quick-replies/${encodeURIComponent(reply.id)}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) throw new Error(data.message || 'delete');
            replies = replies.filter((r) => r.id !== reply.id);
            if (editing === reply.id) startNew();
            renderList();
          } catch (err) {
            note.textContent = err.message && err.message !== 'delete' ? err.message : 'تعذّر الحذف. جرّب كمان مرة.';
          }
        });
        rowActions.append(edit, remove);
        row.append(rowActions);
        list.append(row);
      }
    }

    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const res = await adminFetch(editing ? `/admin/api/quick-replies/${encodeURIComponent(editing)}` : '/admin/api/quick-replies', {
          method: editing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title.value, text: text.value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          note.textContent = data.message || 'تعذّر الحفظ.';
          return;
        }
        replies = editing
          ? replies.map((r) => (r.id === editing ? data.reply : r))
          : [...replies, data.reply];
        replies.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
        renderList();
        startNew();
        note.textContent = 'تم الحفظ.';
      } catch (_) {
        note.textContent = 'تعذّر الحفظ. جرّب كمان مرة.';
      } finally {
        save.disabled = false;
      }
    });
    reset.addEventListener('click', startNew);

    const previousFocus = document.activeElement;
    function close() {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
    }
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    }
    done.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);

    box.append(list, title, text, note, actions);
    overlay.append(box);
    document.body.append(overlay);
    renderList();
    title.focus();
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('#quickRepliesButton');
    if (button) {
      event.preventDefault();
      openPanel(button);
      return;
    }
    // A click outside the open panel closes it.
    const panel = document.getElementById('quickRepliesPanel');
    if (panel && !panel.contains(event.target)) closePanel();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.getElementById('quickRepliesPanel')) closePanel();
  });
})();
