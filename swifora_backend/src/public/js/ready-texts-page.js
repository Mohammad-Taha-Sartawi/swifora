// The owner's page «الأسباب والرسائل الجاهزة»: every list of ready reasons
// and messages, each opened in a window to change, add, hide, put in order
// or give back as it was. The server (services/readyTexts.js) checks it.
// Uses main.js: adminFetch, adminConfirm, adminAlert, showPopup,
// closeListModal; ready-texts.js: setReadyTexts, fillReadyText.
(function readyTextsPage() {
  let page = null; // what the server sent

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (className, text, onClick, label = '') => {
    const node = el('button', className, text);
    node.type = 'button';
    if (label) { node.setAttribute('aria-label', label); node.title = label; }
    node.addEventListener('click', onClick);
    return node;
  };
  const example = (text, parts) => fillReadyText(text, Object.fromEntries(parts.map((part) => [part.name, part.example])));

  // ---- The lists -------------------------------------------------------------------
  function listRow(list) {
    const row = button('text-entry', undefined, () => openList(list.key));
    const shown = list.items.filter((item) => !item.hidden);
    const text = el('span', 'text-entry-text');
    text.append(el('strong', '', list.name), el('span', 'text-entry-example', shown.length ? shown.map((item) => item.label).join('، ') : 'ما في ولا واحد ظاهر.'));
    const badges = el('span', 'text-entry-badges');
    badges.append(el('span', 'text-badge', `${shown.length} ظاهر`));
    if (list.changed) badges.append(el('span', 'text-badge changed', 'معدّلة'));
    row.append(text, badges);
    return row;
  }

  function render(box) {
    box.replaceChildren();
    for (const [kind, title] of [['reasons', 'أسباب جاهزة'], ['messages', 'رسائل جاهزة من جوالك']]) {
      const section = el('section', 'text-group');
      section.append(el('h3', '', title), ...page.lists.filter((list) => list.kind === kind).map(listRow));
      box.append(section);
    }
  }

  const pageBox = () => document.getElementById('readyTextsBody');

  async function load() {
    const box = pageBox();
    box.replaceChildren(el('p', 'text-empty', 'جاري التحميل...'));
    try {
      const res = await adminFetch('/admin/ready-texts/manage');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error('load');
      page = data;
      render(box);
    } catch (_) {
      box.replaceChildren(el('p', 'text-empty', 'ما قدرنا نحمّل القوائم. سكّر الشاشة وافتحها من جديد.'));
    }
  }

  // ---- One list ----------------------------------------------------------------------
  const ONLY = {
    owes: 'بتطلع بس لما يكون عليه إشي يدفعه',
    steps: 'بتطلع بس لما يكون عنده طلبات لازم يخلّصها',
  };

  function itemNotes(item) {
    return [
      item.fixed && 'ثابت: النظام بيعرفه من كلامه، فما بيتغيّر وما بينخفى. بتقدر تغيّر مكانه.',
      item.keep && 'لازم يضل ظاهر، وفيه {رابط_التأكيد}. لما إيميله مش مؤكَّد بيطلع أول واحد.',
      item.only && ONLY[item.only],
      item.money && !item.fixed && 'عن المصاري: الموظف اللي ما بيشوف المصاري بيقرأ بداله «السبب مالي».',
    ].filter(Boolean);
  }

  function itemRow(list, item, { move, drop, sync }) {
    const row = el('div', 'ready-item');
    row.item = item;
    const isMessage = list.kind === 'messages';
    const text = el(isMessage ? 'textarea' : 'input', 'admin-dialog-input');
    if (isMessage) text.rows = 4; else text.type = 'text';
    text.value = item.text;
    text.maxLength = page.textMax[list.kind];
    text.disabled = item.fixed;
    text.setAttribute('aria-label', isMessage ? 'نص الرسالة' : 'السبب اللي بيوصل');
    text.addEventListener('input', () => { item.text = text.value; sync(); });
    if (list.labelled) {
      const label = el('input', 'admin-dialog-input ready-item-label');
      label.type = 'text';
      label.value = item.label;
      label.maxLength = page.labelMax;
      label.placeholder = 'اسم الزر';
      label.setAttribute('aria-label', 'اسم الزر');
      label.addEventListener('input', () => { item.label = label.value; sync(); });
      row.append(label);
    }
    row.append(text);
    for (const note of itemNotes(item)) row.append(el('small', '', note));
    if (list.parts.length > 0) {
      const parts = el('div', 'freeze-chips');
      for (const part of list.parts) {
        parts.append(button('freeze-chip', `{${part.name}}`, () => {
          const at = text.selectionStart ?? text.value.length;
          text.setRangeText(`{${part.name}}`, at, text.selectionEnd ?? at, 'end');
          item.text = text.value;
          sync();
          text.focus();
        }, `${part.label}${part.needed ? ' (لازم يضل)' : ''}`));
      }
      row.append(parts);
    }
    const tools = el('div', 'ready-item-tools');
    tools.append(button('action-btn', '▲', () => move(row, -1), 'قدّمه'), button('action-btn', '▼', () => move(row, 1), 'أخّره'));
    if (!item.original) {
      tools.append(button('action-btn danger', 'احذفه', () => drop(row)));
    } else {
      if (!item.fixed && !item.keep) {
        const hide = button('action-btn', '', () => { item.hidden = !item.hidden; draw(); sync(); });
        const draw = () => { hide.textContent = item.hidden ? 'أظهره' : 'اخفيه'; row.classList.toggle('is-hidden', item.hidden); };
        draw();
        tools.append(hide);
      }
    }
    row.append(tools);
    return row;
  }

  function openList(key) {
    const list = page.lists.find((one) => one.key === key);
    document.getElementById('listModalTitle').textContent = list.name;
    document.getElementById('listModalSub').textContent = list.where;

    const form = el('form', 'freeze-form ready-editor');
    form.noValidate = true;
    const rows = el('div', 'ready-items');
    const error = el('p', 'form-error');
    error.setAttribute('role', 'alert');
    const preview = el('div', 'freeze-preview');
    const sync = () => {
      error.textContent = '';
      document.getElementById('listModal').dataset.dirty = '1';
      drawPreview();
    };
    const drawPreview = () => {
      const shown = [...rows.children].map((row) => row.item).filter((item) => !item.hidden && item.text.trim());
      preview.replaceChildren(el('span', 'freeze-label', list.kind === 'messages' ? 'هيك بتوصل (للمثال)' : 'هيك بتطلع للفريق'));
      if (list.kind === 'messages') {
        shown.forEach((item) => preview.append(el('p', '', `${item.label}: ${example(item.text, list.parts)}`)));
      } else {
        const chips = el('div', 'freeze-chips');
        shown.forEach((item) => chips.append(el('span', 'text-badge', list.labelled ? item.label : item.text)));
        preview.append(chips);
      }
    };
    const actions = {
      sync,
      move(row, step) {
        const all = [...rows.children];
        const at = all.indexOf(row);
        const to = at + step;
        if (to < 0 || to >= all.length) return;
        all.splice(to, 0, all.splice(at, 1)[0]);
        rows.replaceChildren(...all);
        sync();
      },
      drop(row) { row.remove(); sync(); },
    };
    rows.append(...list.items.map((item) => itemRow(list, { ...item }, actions)));
    drawPreview();

    const save = el('button', 'action-btn success', 'احفظ');
    save.type = 'submit';
    const send = async (payload) => {
      if (save.disabled) return;
      save.disabled = true;
      try {
        const res = await adminFetch(`/admin/ready-texts/${encodeURIComponent(key)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, version: page.version }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.message);
        page.version = data.version;
        Object.assign(list, data.list);
        setReadyTexts(data.lists);
        render(pageBox());
        closeListModal();
      } catch (problem) {
        error.textContent = problem.message || 'ما انحفظ. تأكد من الإنترنت وجرّب كمان مرة.';
        document.getElementById('listModal').dataset.dirty = '1';
      } finally {
        save.disabled = false;
      }
    };
    const foot = el('div', 'freeze-actions');
    foot.append(save, button('action-btn', list.kind === 'messages' ? 'ضيف رسالة' : 'ضيف سبب', () => {
      if (rows.children.length >= page.itemsMax) { error.textContent = `أكثر إشي ${page.itemsMax} بالقائمة.`; return; }
      const row = itemRow(list, { id: '', label: '', text: '', hidden: false, original: null }, actions);
      rows.append(row);
      sync();
      row.querySelector('input')?.focus();
    }));
    if (list.changed) {
      foot.append(button('action-btn', 'رجّع الأصلية', async () => {
        if (await adminConfirm(`بدك ترجّع قائمة «${list.name}» زي الأصل؟ اللي ضفته بينحذف، واللي غيّرته أو خبّيته بيرجع.`)) send({ reset: true });
      }));
    }
    form.append(
      el('p', 'freeze-hint', `${list.must ? 'لازم يضل واحد ظاهر على الأقل. ' : ''}التغيير بيبين من المرة الجاية اللي بتنفتح فيها الشاشة. اللي انحفظ قبل بيضل بكلامه القديم.`),
      ...list.system.map((line) => el('p', 'freeze-hint', `ثابت: ${line}`)),
      rows, preview, error, foot,
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      send({ items: [...rows.children].map(({ item }) => ({ id: item.id, label: list.labelled ? item.label : item.text, text: item.text, hidden: item.hidden })) });
    });
    document.getElementById('listModalContent').replaceChildren(form);
    showPopup(document.getElementById('listModal'));
  }

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'ready-texts') load();
  });
}());
