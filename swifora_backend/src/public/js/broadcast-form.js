// What the owner added to a group message on 2026-12-24: one picture and one
// button, and a day and a time to send it by itself. Everything here is
// optional: a form left as it was sends as it always did.
//
// An app from before shows the text alone, and the form says so.
// The server checks all of it (services/broadcastSending.js,
// broadcastButton.js, broadcastSchedule.js).
// Uses main.js: adminFetch, adminCan, adminConfirm, adminAlert,
// BROADCAST_TARGETS, BROADCAST_GROUP_NAMES, AD_SCREEN_LABELS, adLinkLabel,
// lightAdImage, adImageShapeProblem, palestineInputValue,
// formatDisplayDateTime; and place-picks.js.
const BUTTON_LABEL_MAX = 30;
const BROADCAST_SCREENS = Object.freeze({
  users: ['create_order', 'my_orders', 'support', 'notifications', 'shop', 'deals', 'insurance_wallet'],
  drivers: ['my_orders', 'support', 'notifications', 'earnings', 'work_hours', 'insurance_wallet'],
  stores: ['create_order', 'my_orders', 'support', 'notifications', 'catalog', 'store_hours', 'store_sales', 'insurance_wallet'],
});

const broadcastEl = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function broadcastField(text, input) {
  const label = broadcastEl('label', 'form-group broadcast-field');
  label.append(broadcastEl('span', '', text), input);
  return label;
}

function broadcastSelect(options) {
  const select = broadcastEl('select');
  for (const [value, name] of options) {
    const option = broadcastEl('option', '', name);
    option.value = value;
    select.append(option);
  }
  return select;
}

// ---- «صورة وزر» ----

let broadcastStores = null; // [{ _id, name, area }], read once

async function readBroadcastStores() {
  if (broadcastStores) return broadcastStores;
  try {
    const res = await adminFetch('/admin/broadcast/stores');
    const data = await res.json();
    if (res.ok && Array.isArray(data.stores)) broadcastStores = data.stores;
  } catch (_) {
    // Asked again the next time the list is opened.
  }
  return broadcastStores || [];
}

/**
 * The box of a message's picture and button, for the form of [target] and
 * the window that changes a sent one. { node, read(), set(value), onChange }.
 */
function broadcastExtrasBox(target, onChange = () => {}) {
  let picture = ''; // the one it has already
  let removed = false;
  let shown = ''; // what the preview draws

  const file = broadcastEl('input');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp,image/gif';
  const drop = broadcastEl('button', 'staff-btn', 'شيل الصورة');
  drop.type = 'button';
  const type = broadcastSelect([
    ['', 'بدون زر'],
    ['app', 'بيفتح شاشة بالتطبيق'],
    ...(target === 'users' ? [['store', 'بيفتح صفحة متجر']] : []),
    ['url', 'بيفتح رابط'],
  ]);
  const label = broadcastEl('input');
  label.type = 'text';
  label.maxLength = BUTTON_LABEL_MAX;
  label.placeholder = 'مثلاً: اطلب هلأ';
  const screen = broadcastSelect(BROADCAST_SCREENS[target].map((name) => [name, AD_SCREEN_LABELS[name]]));
  const store = broadcastSelect([['', '— اختر المتجر —']]);
  const url = broadcastEl('input');
  url.type = 'url';
  url.dir = 'ltr';
  url.maxLength = 500;
  url.placeholder = 'https://example.com';

  const labelField = broadcastField('الكلام اللي على الزر', label);
  const fields = { app: broadcastField('أي شاشة؟', screen), store: broadcastField('أي متجر؟', store), url: broadcastField('الرابط', url) };
  const node = broadcastEl('details', 'broadcast-extras');
  node.append(
    broadcastEl('summary', '', 'صورة وزر (اختياري)'),
    broadcastEl('p', 'broadcast-edit-note', 'التطبيقات القديمة بتعرض النص لحاله، بدون الصورة والزر. فخلّي كل إشي مهم مكتوب بالنص.'),
    broadcastField('صورة وحدة بالعرض (مثل 1200 × 540)', file),
    drop,
    broadcastField('الزر', type),
    labelField,
    ...Object.values(fields),
  );

  function sync() {
    labelField.hidden = !type.value;
    for (const [name, field] of Object.entries(fields)) field.hidden = type.value !== name;
    drop.hidden = !shown;
    onChange();
  }

  /** [storeId] chosen, in the list also when it is not among today's stores. */
  async function fillStores(storeId = store.value) {
    const stores = await readBroadcastStores();
    const rows = stores.map((row) => [row._id, [row.name, row.area].filter(Boolean).join(' · ')]);
    if (storeId && !rows.some(([id]) => id === storeId)) rows.push([storeId, 'متجر محذوف']);
    store.replaceChildren(...broadcastSelect([['', '— اختر المتجر —'], ...rows]).children);
    store.value = storeId;
  }

  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    const reader = new FileReader();
    reader.addEventListener('load', () => { shown = String(reader.result); sync(); });
    reader.readAsDataURL(chosen);
  });
  drop.addEventListener('click', () => {
    file.value = '';
    shown = '';
    removed = true;
    sync();
  });
  type.addEventListener('change', () => {
    if (type.value === 'store') fillStores();
    sync();
  });
  label.addEventListener('input', sync);

  function linkOf() {
    if (type.value === 'app') return `app:${screen.value}`;
    if (type.value === 'store') return store.value ? `store:${store.value}` : '';
    return type.value === 'url' ? url.value.trim() : '';
  }

  return {
    node,
    preview: () => ({ image: shown, buttonLabel: type.value ? label.value.trim() : '' }),
    /** { fields, file } to send, or { error }. */
    read() {
      const buttonLabel = type.value ? label.value.trim() : '';
      const link = linkOf();
      if (type.value === 'store' && !link) return { error: 'اختر المتجر اللي بيفتحه الزر.' };
      if (type.value === 'url' && !/^https:\/\/\S+$/i.test(link)) return { error: 'الرابط لازم يبلّش بـ https://' };
      if (type.value && !buttonLabel) return { error: 'اكتب الكلام اللي على الزر.' };
      const chosen = file.files?.[0] || null;
      return { fields: { link, buttonLabel, ...(removed && picture && !chosen ? { removePicture: true } : {}) }, file: chosen };
    },
    set({ image = '', link = '', buttonLabel = '' } = {}) {
      picture = image;
      shown = image;
      removed = false;
      file.value = '';
      label.value = buttonLabel;
      type.value = link.startsWith('app:') ? 'app' : link.startsWith('store:') ? 'store' : link ? 'url' : '';
      if (type.value === 'app') screen.value = link.slice(4);
      if (type.value === 'store') fillStores(link.slice(6));
      url.value = type.value === 'url' ? link : '';
      node.open = Boolean(image || link);
      sync();
    },
  };
}

/** The request of [fields]: with a picture as a form, else as JSON. Throws with the words of a picture that does not fit. */
async function broadcastRequest(method, fields, file) {
  if (!file) return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) };
  const problem = await adImageShapeProblem([file]);
  if (problem) throw new Error(problem);
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, Array.isArray(value) ? value.join('|') : String(value));
  body.append('images', await lightAdImage(file));
  return { method, body };
}

// ---- The three pages: the box, «متى؟», how it will look, and those waiting ----

const broadcastForms = {}; // target -> { box, later, when, preview, banner, list, editing, waiting }

const broadcastFields = (target) => {
  const names = BROADCAST_TARGETS[target];
  return { title: document.getElementById(names.title), body: document.getElementById(names.body), result: document.getElementById(names.result) };
};

function drawBroadcastPreview(target) {
  const form = broadcastForms[target];
  const { title, body } = broadcastFields(target);
  const { image, buttonLabel } = form.box.preview();
  const parts = [];
  if (image) {
    const img = broadcastEl('img');
    img.src = image;
    img.alt = 'صورة الرسالة';
    parts.push(img);
  }
  parts.push(broadcastEl('strong', '', title.value.trim() || 'العنوان'), broadcastEl('p', '', body.value.trim() || 'نص الرسالة'));
  if (buttonLabel) parts.push(broadcastEl('span', 'broadcast-look-button', buttonLabel));
  parts.push(broadcastEl('span', 'broadcast-look-ok', 'تم'));
  form.preview.replaceChildren(...parts);
}

function drawBroadcastWhen(target) {
  const form = broadcastForms[target];
  form.when.parentElement.hidden = !form.later.checked;
  form.banner.hidden = !form.editing;
}

function buildBroadcastForm(target) {
  const { body, title } = broadcastFields(target);
  const form = { editing: null, waiting: new Map() };
  broadcastForms[target] = form;
  form.box = broadcastExtrasBox(target, () => { if (form.preview) drawBroadcastPreview(target); });

  const choice = (name, checked) => {
    const input = broadcastEl('input');
    input.type = 'radio';
    input.name = `${target}BroadcastWhen`;
    input.checked = checked;
    const option = broadcastEl('label', 'audience-option');
    const text = broadcastEl('span');
    text.append(broadcastEl('b', '', name));
    option.append(input, text);
    input.addEventListener('change', () => drawBroadcastWhen(target));
    return { input, option };
  };
  const now = choice('هلأ', true);
  const later = choice('بيوم وساعة أختارهم', false);
  form.now = now.input;
  form.later = later.input;
  const when = broadcastEl('fieldset', 'broadcast-audience broadcast-when');
  const whenTitle = broadcastEl('legend', '', 'متى تنبعت؟');
  whenTitle.dataset.helpPart = 'broadcast-when';
  when.append(whenTitle, now.option, later.option);

  form.when = broadcastEl('input');
  form.when.type = 'datetime-local';
  const moment = broadcastField('اليوم والساعة (بتوقيت فلسطين)', form.when);
  moment.append(broadcastEl('small', '', 'بتنبعت لحالها بوقتها، للي بيكونوا بالمجموعة وقتها. لو السيرفر واقف وقتها بتنبعت لما يرجع، إلا إذا مرّ أكثر من 3 ساعات: ما بتنبعت وبيوصل خبر للمدير.'));

  form.banner = broadcastEl('div', 'broadcast-editing');
  const stop = broadcastEl('button', 'staff-btn', 'اترك التعديل');
  stop.type = 'button';
  stop.addEventListener('click', () => clearBroadcastForm(target));
  form.banner.append(broadcastEl('span', '', 'عم تعدّل رسالة لسا ما انبعتت.'), stop);

  form.preview = broadcastEl('div', 'broadcast-look');
  const look = broadcastEl('div', 'form-group');
  look.append(broadcastEl('span', 'broadcast-look-name', 'هيك بتطلع بالتطبيق'), form.preview);
  title.addEventListener('input', () => drawBroadcastPreview(target));
  body.addEventListener('input', () => drawBroadcastPreview(target));

  const group = body.parentElement;
  group.after(form.box.node, when, moment, look);
  group.parentElement.prepend(form.banner);

  form.list = broadcastEl('div', 'broadcast-archive broadcast-scheduled');
  group.parentElement.after(form.list);
  form.list.hidden = true;
  form.box.set();
  drawBroadcastWhen(target);
}

/** What was added to the form of [target]: { fields, file, sendAt, editing }, or { error }. */
function broadcastExtras(target) {
  const form = broadcastForms[target];
  const extras = form.box.read();
  if (extras.error) return extras;
  if (!form.later.checked) {
    return form.editing ? { error: 'هاي رسالة مجدولة: اختر يوم وساعة، أو اكبس «اترك التعديل».' } : extras;
  }
  if (!form.when.value) return { error: 'اختر اليوم والساعة.' };
  return { ...extras, sendAt: form.when.value, editing: form.editing };
}

/** Where a message of [target] is sent to, and with what. */
async function broadcastCall(target, fields, extras) {
  const { sendAt, editing } = extras;
  const all = { ...fields, ...extras.fields, ...(sendAt ? { sendAt } : {}), ...(editing ? { seen: editing.version } : {}) };
  const later = sendAt ? `/scheduled${editing ? `/${encodeURIComponent(editing.id)}` : ''}` : '';
  return [`/admin/broadcast/${target}${later}`, await broadcastRequest(editing ? 'PUT' : 'POST', all, extras.file)];
}

/** «يوم الاثنين 28/12/2026 8:00 PM», as the form has it (Palestine's clock already). */
function broadcastMomentText(value) {
  const [day, time] = value.split('T');
  const [year, month, date] = day.split('-');
  const [hour, minute] = time.split(':').map(Number);
  const name = new Date(Date.UTC(Number(year), Number(month) - 1, Number(date))).toLocaleDateString('ar-u-nu-latn', { weekday: 'long', timeZone: 'UTC' });
  return `يوم ${name} ${date}/${month}/${year} الساعة ${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The lines the question before sending adds for the picture and the button. */
function broadcastExtrasText({ fields, file }, target) {
  const lines = [];
  if (file || broadcastForms[target].box.preview().image) lines.push('ومعها صورة.');
  if (fields.buttonLabel) lines.push(`وزر «${fields.buttonLabel}».`);
  return lines.length ? `\n${lines.join(' ')}` : '';
}

/** The form empty again, after a message was scheduled or its change dropped. */
function clearBroadcastForm(target) {
  const form = broadcastForms[target];
  const { title, body } = broadcastFields(target);
  title.value = '';
  body.value = '';
  form.editing = null;
  form.now.checked = true;
  form.later.checked = false;
  form.when.value = '';
  form.box.set();
  // Back to everywhere; a staff member's only governorate stays.
  chooseBroadcastWhere(target, adminAccount.governorates.length === 1 ? adminAccount.governorates[0] : '');
  chooseBroadcastAudience(target, 'all');
  drawBroadcastWhen(target);
}

function chooseBroadcastWhere(target, governorate = '', areas = []) {
  const where = broadcastWhereBox(target);
  if (!where) return;
  const select = where.querySelector('select');
  // A name that is no longer in the list stays chosen, and the server says
  // so: left out, the message would go everywhere.
  if (governorate && ![...select.options].some((option) => option.value === governorate)) {
    const option = broadcastEl('option', '', governorate);
    option.value = governorate;
    select.append(option);
  }
  select.value = governorate;
  drawBroadcastPlaces(where);
  where.querySelectorAll('.pick-list input').forEach((input) => { input.checked = areas.includes(input.value); });
  placeChosen(where);
}

function chooseBroadcastAudience(target, audience) {
  document.querySelectorAll(`[data-broadcast-audience="${target}"] input[type="radio"]`).forEach((input) => { input.checked = input.value === audience; });
  renderBroadcastAudience(target);
}

// ---- Those waiting ----

function scheduledCard(target, message) {
  const card = broadcastEl('div', `archive-item${message.problem ? ' is-missed' : ''}`);
  const moment = broadcastEl('p', 'scheduled-when');
  moment.append(broadcastEl('strong', '', message.problem
    ? (message.state === 'sent' ? 'انبعتت لجزء منهم بس' : 'ما انبعتت')
    : message.state === 'sending' ? 'عم تنبعت هلأ' : `بتنبعت ${formatDisplayDateTime(message.sendAt)}`));
  if (message.problem) moment.append(broadcastEl('span', '', ` (موعدها كان ${formatDisplayDateTime(message.sendAt)}). ${message.problem}`));
  card.append(moment, broadcastEl('div', 'archive-title', message.title), broadcastEl('div', 'archive-body', message.body));
  const extras = broadcastExtrasLine(message);
  if (extras) card.append(extras);
  const actions = broadcastEl('div', 'archive-actions');
  const button = (action, name, tone = '') => {
    const node = broadcastEl('button', `staff-btn${tone}`, name);
    node.type = 'button';
    Object.assign(node.dataset, { adminCapability: adminActionCapability || '', adminAction: action, adminArgCount: '2', 'adminArg-1': target, 'adminArg-2': message._id });
    actions.append(node);
  };
  if (message.state === 'waiting') button('editScheduledBroadcast', 'عدّلها');
  if (message.state === 'missed') button('editScheduledBroadcast', 'اختر لها وقت جديد');
  if (message.state === 'waiting' || message.state === 'missed') button('cancelScheduledBroadcast', 'ألغيها', ' staff-btn-danger');
  if (message.problem && adminCan('owner')) button('seenScheduledBroadcast', 'تمام، شفتها');
  if (actions.children.length) card.append(actions);
  const meta = broadcastEl('div', 'archive-meta');
  meta.append(
    broadcastEl('span', '', `${BROADCAST_GROUP_NAMES[target][message.audience]} · ${message.where || 'كل المحافظات'}`),
    broadcastEl('span', '', message.byName),
  );
  card.append(meta);
  return card;
}

/** The picture and the button of a message in a list, or null. */
function broadcastExtrasLine({ image, link, buttonLabel }) {
  if (!image && !buttonLabel) return null;
  const line = broadcastEl('div', 'archive-extras');
  if (image) {
    const img = broadcastEl('img');
    img.src = image;
    img.alt = 'صورة الرسالة';
    img.loading = 'lazy';
    line.append(img);
  }
  if (buttonLabel) {
    const button = broadcastEl('span', 'archive-button');
    button.append(broadcastEl('b', '', buttonLabel), broadcastEl('small', '', adLinkLabel(link, storeNameOf(link))));
    line.append(button);
  }
  return line;
}

const storeNameOf = (link) => (broadcastStores || []).find((store) => link === `store:${store._id}`)?.name || (String(link).startsWith('store:') ? 'المتجر اللي اخترته' : '');

async function loadScheduledBroadcasts(target) {
  const form = broadcastForms[target];
  if (!form) return;
  try {
    const res = await adminFetch(`/admin/broadcast/scheduled/${target}`);
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.messages)) return;
    form.waiting = new Map(data.messages.map((message) => [message._id, message]));
    if (data.messages.some((message) => message.link.startsWith('store:'))) await readBroadcastStores();
    const head = broadcastEl('div', 'archive-header');
    head.append(broadcastEl('h3', '', 'رسائل بتستنى موعدها'), broadcastEl('span', '', String(data.messages.length)));
    const list = broadcastEl('div', 'archive-list');
    list.append(...data.messages.map((message) => scheduledCard(target, message)));
    form.list.replaceChildren(head, list);
    form.list.hidden = data.messages.length === 0;
  } catch (_) {
    // The list stays as it was; the page reads it again.
  }
}

/** Puts a waiting message in the form, to be changed and saved. */
async function openScheduledEdit(target, id) {
  const form = broadcastForms[target];
  const message = form?.waiting.get(id);
  if (!message) return;
  const { title, body, result } = broadcastFields(target);
  title.value = message.title;
  body.value = message.body;
  result.textContent = '';
  result.className = 'broadcast-result';
  form.editing = { id, version: message.version };
  form.now.checked = false;
  form.later.checked = true;
  form.when.value = message.state === 'missed' ? '' : palestineInputValue(message.sendAt);
  form.box.set(message);
  drawBroadcastWhen(target);
  chooseBroadcastAudience(target, message.audience);
  await openBroadcastWhere(target);
  chooseBroadcastWhere(target, message.governorate, message.areas);
  form.banner.scrollIntoView?.({ block: 'center' });
  title.focus();
}

async function changeScheduled(target, id, path) {
  try {
    const res = await adminFetch(`/admin/broadcast/${target}/scheduled/${encodeURIComponent(id)}/${path}`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) await adminAlert(data.message || 'ما زبطت. جرّب كمان مرة.');
    else if (broadcastForms[target].editing?.id === id) clearBroadcastForm(target);
  } catch (_) {
    await adminAlert('ما زبطت. تأكد من الإنترنت وجرّب كمان مرة.');
  }
  loadScheduledBroadcasts(target);
}

async function confirmScheduledCancel(target, id) {
  const message = broadcastForms[target]?.waiting.get(id);
  if (!message || !await adminConfirm(`بدك تلغي رسالة «${message.title}»؟ ما رح تنبعت لحدا.`)) return;
  await changeScheduled(target, id, 'cancel');
}

Object.keys(BROADCAST_TARGETS).forEach((target) => {
  if (document.getElementById(BROADCAST_TARGETS[target].body)) buildBroadcastForm(target);
});
