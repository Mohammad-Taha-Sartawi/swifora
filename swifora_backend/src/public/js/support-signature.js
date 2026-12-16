// «اسمك بمحادثات الدعم» in حسابي, for the owner only (the owner,
// 2026-12-16): «موظف» or «موظفة» and a name; the app shows it inside each
// support reply the owner sends («سارة · موظفة دعم»). The server:
// routes/adminApi.js /support-signature, services/supportSignature.js.
// Staff accounts' lines carry their own account name (no setting here).
// Uses main.js: adminFetch, supportSignatureText.
(function supportSignature() {
  const open = document.getElementById('supportSignatureOpen');
  const summary = document.getElementById('supportSignatureSummary');
  if (!open) return;

  const TITLES = ['موظف', 'موظفة'];
  let current = null; // { title, name } or null

  const label = (signature) => supportSignatureText(signature);

  function showSummary() {
    if (!summary) return;
    summary.textContent = current
      ? `بيظهر: «${label(current)}»`
      : 'ردودك بالدعم بدون اسم. اختار اسم يظهر للمستخدم.';
  }

  async function load() {
    try {
      const res = await adminFetch('/admin/api/support-signature');
      const data = await res.json();
      if (data.success) {
        current = data.signature || null;
        showSummary();
      }
    } catch (_) {
      // The summary keeps its first text.
    }
  }

  function openBox() {
    const panel = document.getElementById('accountPanel');
    if (panel && !panel.hidden) document.getElementById('accountToggle')?.click();
    const overlay = document.createElement('div');
    overlay.className = 'admin-dialog-overlay';
    const box = document.createElement('div');
    box.className = 'admin-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'اسمك بمحادثات الدعم');

    const intro = document.createElement('p');
    intro.className = 'admin-dialog-message';
    intro.textContent = 'اسمك بمحادثات الدعم: بيظهر للزبون والسائق والمتجر جوّا كل رسالة بتبعتها من حسابك. الرسائل القديمة بتضل بالاسم اللي انبعتت فيه.';

    // The same chips as the other choices in the dashboard (signup-message.js).
    const choices = document.createElement('div');
    choices.className = 'signup-message-choices';
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'موظف أو موظفة');
    let title = current?.title || 'موظفة';
    const chips = [];
    TITLES.forEach((value) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'signup-message-choice';
      chip.textContent = value;
      chip.setAttribute('aria-pressed', String(value === title));
      chip.addEventListener('click', () => {
        title = value;
        chips.forEach((other) => other.setAttribute('aria-pressed', String(other === chip)));
        refresh();
      });
      chips.push(chip);
      choices.append(chip);
    });

    const field = document.createElement('input');
    field.type = 'text';
    field.className = 'admin-dialog-input';
    field.maxLength = 30;
    field.placeholder = 'الاسم، مثلاً: سارة';
    field.setAttribute('aria-label', 'الاسم');
    field.value = current?.name || '';

    const preview = document.createElement('p');
    preview.className = 'signup-message-note';
    preview.setAttribute('role', 'status');

    const actions = document.createElement('div');
    actions.className = 'admin-dialog-actions';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'admin-dialog-ok';
    save.textContent = 'حفظ';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'admin-dialog-cancel';
    clear.textContent = 'بدون اسم';
    clear.hidden = !current;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'admin-dialog-cancel';
    cancel.textContent = 'إلغاء';
    actions.append(save, clear, cancel);

    function refresh() {
      const name = field.value.replace(/\s+/g, ' ').trim();
      preview.textContent = name ? `بيظهر للمستخدم: «${label({ title, name })}»` : 'اكتب الاسم.';
    }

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

    async function send(body) {
      save.disabled = true;
      clear.disabled = true;
      try {
        const res = await adminFetch('/admin/api/support-signature', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.success) {
          preview.textContent = data.message || 'تعذّر الحفظ.';
          return;
        }
        current = data.signature || null;
        showSummary();
        close();
      } catch (_) {
        preview.textContent = 'تعذّر الحفظ. جرّب كمان مرة.';
      } finally {
        save.disabled = false;
        clear.disabled = false;
      }
    }

    field.addEventListener('input', refresh);
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        save.click();
      }
    });
    save.addEventListener('click', () => send({ title, name: field.value }));
    clear.addEventListener('click', () => send({ clear: true }));
    cancel.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);

    box.append(intro, choices, field, preview, actions);
    overlay.append(box);
    document.body.append(overlay);
    refresh();
    field.focus();
  }

  open.addEventListener('click', openBox);
  load();
})();
