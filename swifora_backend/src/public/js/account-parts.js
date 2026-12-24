// Parts of a driver's or a store's file read together when it opens (the
// owner, 2026-12-24): the blue badge's conditions, a driver's orders
// outside his governorate, and the made-up places his phone sent. Each part draws itself from
// its piece of the answer; its buttons carry data-part-action and what they
// need. The server: services/accountFileParts.js.
// Uses main.js: accountChip, accountFields, accountSection, adminAlert,
// adminConfirm, adminFetch, escapeHtml, formatDisplayDate,
// formatDisplayDateTime; order-window.js: openActionPopup.
const PART_PATHS = Object.freeze({ driver: 'drivers', store: 'stores' });

const partUrl = (kind, id, rest) => `/admin/${PART_PATHS[kind]}/${encodeURIComponent(id)}/${rest}`;

/** A button of a part: [data] becomes its data-part-* attributes. */
function partButton(action, data, label, icon, extraClass = '') {
  const attributes = Object.entries(data).map(([key, value]) => ` data-part-${key}="${escapeHtml(String(value ?? ''))}"`).join('');
  return `<button type="button" class="action-btn${extraClass ? ` ${extraClass}` : ''}" data-part-action="${escapeHtml(action)}"${attributes}><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(label)}</button>`;
}

// ---- «شروط الشارة الزرقاء» ----
function badgeConditionHtml(condition) {
  const notes = [
    condition.note,
    condition.hand && condition.ok ? `علّمها ${condition.by || 'الفريق'} ${formatDisplayDateTime(condition.at)}` : '',
    condition.hand && !condition.ok ? 'بتتعلّم باليد' : '',
    condition.saidAt && !condition.ok ? `لقينا «تم» منه بالدعم ${formatDisplayDateTime(condition.saidAt)}: تأكد إنها عن الشارة` : '',
  ].filter(Boolean).join(' · ');
  const button = condition.hand
    ? partButton('badge-tick', { key: condition.key, done: condition.ok ? 'false' : 'true' }, condition.ok ? 'شيل العلامة' : 'علّمها', condition.ok ? 'rotate-left' : 'check')
    : '';
  return `<li>${accountChip(condition.ok ? 'موجود' : 'ناقص', condition.ok ? 'ok' : 'warn', condition.ok ? 'check' : 'xmark')}
    <span>${escapeHtml(condition.label)}${notes ? ` <small>${escapeHtml(notes)}</small>` : ''}</span>${button}</li>`;
}

function badgePartHtml(badge) {
  const state = badge.given
    ? 'عنده الشارة الزرقاء، وبتضل عنده حتى لو نقص إشي من هون.'
    : badge.missing.length ? `ناقصه ${badge.missing.length}. إنت اللي بتقرر: الزر «توثيق الحساب» بيشتغل حتى لو في ناقص.` : 'كل الشروط موجودة. اعطيه الشارة من زر «توثيق الحساب».';
  return `<p class="acct-hint">${escapeHtml(state)}</p><ul class="badge-conditions">${badge.conditions.map(badgeConditionHtml).join('')}</ul>`;
}

// ---- «الطلبات برّا محافظته» ----
function outsidePartHtml(outside) {
  const { forbidden } = outside;
  const rows = [
    ['مشغّلها؟', forbidden
      ? `${accountChip('ممنوع', 'bad', 'ban')} <small>${escapeHtml(`السبب: ${forbidden.reason} · من ${formatDisplayDateTime(forbidden.at)}${forbidden.by ? ` · منعه ${forbidden.by}` : ''}`)}</small>`
      : outside.on ? accountChip('آه، شغّالة', 'ok', 'check') : accountChip('لا، مسكّرة', '', 'minus')],
    outside.on && outside.since ? ['من أيمتى', escapeHtml(formatDisplayDateTime(outside.since))] : null,
    outside.now ? ['وين هلأ', escapeHtml(`محافظة ${outside.now}`)] : null,
  ];
  const buttons = forbidden
    ? partButton('outside-allow', {}, 'اسمحله', 'check', 'success')
    : `${outside.on ? partButton('outside-off', {}, 'سكّرها', 'toggle-off') : ''}${partButton('outside-forbid', {}, 'امنعه منها', 'ban')}`;
  return `${accountFields(rows)}<div class="acct-actions">${buttons}</div>`;
}

// ---- «أماكن وهمية» ----
function fakePartHtml(fake) {
  if (!fake) return '<p class="acct-notes-empty">ولا مرة بعت تلفونه مكان وهمي.</p>';
  return `${accountFields([
    ['كم مرة', accountChip(`${fake.count} مرة`, 'warn', 'location-crosshairs')],
    ['آخر مرة', escapeHtml(formatDisplayDateTime(fake.last))],
    ['أول مرة', escapeHtml(formatDisplayDateTime(fake.first))],
  ])}<p class="acct-notes-empty">المكان الوهمي ما بينقبل وما بينحفظ وين كان. اللي بيتكرر بنفس الدقيقة بينحسب مرة وحدة. ما في تجميد تلقائي: إنت بتقرر.</p>`;
}

/** The window that asks why, before he is forbidden. */
function openOutsideForbid({ kind, id, name }) {
  const popup = openActionPopup('امنعه من الطلبات برّا محافظته', `
    <p class="order-window-note">السائق <strong>${escapeHtml(name)}</strong> ما رح توصله طلبات من محافظات ثانية، ومفتاحها بتطبيقه بيضل مسكّر لحد ما تسمحله. طلبات منطقته بتضل توصله عادي، واللي معه بيكمّله.</p>
    <form class="order-action-form" novalidate>
      <label>السبب (بيوصل للسائق)<textarea name="reason" rows="3" maxlength="300" required></textarea></label>
      <button type="submit" class="action-btn danger"><i class="fas fa-ban" aria-hidden="true"></i> امنعه</button>
    </form>`);
  const form = popup.content.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    const done = await sendPartChange(kind, id, 'outside/ban', 'PUT', { reason: form.elements.reason.value.trim() });
    button.disabled = false;
    if (done) popup.close();
  });
}

const FILE_PARTS = Object.freeze({
  badge: { kinds: ['driver', 'store'], icon: 'circle-check', title: 'شروط الشارة الزرقاء', html: badgePartHtml },
  outside: { kinds: ['driver'], icon: 'route', title: 'الطلبات برّا محافظته', html: outsidePartHtml },
  fake: { kinds: ['driver'], icon: 'location-crosshairs', title: 'أماكن وهمية', html: fakePartHtml },
});

/** The parts' places in the file, filled by loadAccountParts. */
function accountFileParts(kind, id, name) {
  return Object.entries(FILE_PARTS).filter(([, part]) => part.kinds.includes(kind)).map(([key, part]) => accountSection({
    key,
    icon: part.icon,
    title: part.title,
    fields: `<div data-file-part="${key}" data-file-kind="${escapeHtml(kind)}" data-file-id="${escapeHtml(id)}" data-file-name="${escapeHtml(name || '')}"><p class="acct-notes-empty">جاري التحميل...</p></div>`,
  })).join('');
}

async function loadAccountParts(container) {
  const places = container?.querySelectorAll ? [...container.querySelectorAll('[data-file-part]')] : [];
  if (places.length === 0) return;
  const { fileKind, fileId } = places[0].dataset;
  try {
    const res = await adminFetch(partUrl(fileKind, fileId, 'parts'));
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error('load');
    places.forEach((place) => { place.innerHTML = FILE_PARTS[place.dataset.filePart].html(data[place.dataset.filePart]); });
  } catch (_) {
    places.forEach((place) => { place.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل هالقسم. افتح الملف كمان مرة.</p>'; });
  }
}

/** Every open file of the account shows what is true now. */
function refreshAccountParts(kind, id) {
  document.querySelectorAll('.acct-page').forEach((file) => {
    if (file.dataset.account === kind && file.dataset.accountId === String(id)) loadAccountParts(file);
  });
}

/** Sends a part's change and says the answer; true when it was done. */
async function sendPartChange(kind, id, rest, method, body) {
  let done = false;
  try {
    const res = await adminFetch(partUrl(kind, id, rest), {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    done = res.ok && data.success === true;
    await adminAlert(data.message || (done ? 'تم.' : 'ما قدرنا نحفظ. جرّب كمان مرة.'));
  } catch (_) {
    await adminAlert('انقطع الاتصال. حدّث الملف وشوف إذا انحفظ.');
  }
  refreshAccountParts(kind, id);
  return done;
}

// What each button of a part does: (the button's data, { kind, id, name }).
const PART_ACTIONS = {
  'badge-tick': ({ partKey, partDone }, { kind, id }) => sendPartChange(kind, id, `badge-conditions/${partKey}`, 'PUT', { done: partDone === 'true' }),
  'outside-off': async (_, { kind, id, name }) => {
    if (await adminConfirm(`نسكّر الطلبات برّا المحافظة عند ${name}؟ بيوصله خبر، وبيقدر يرجّعها من تطبيقه.`)) await sendPartChange(kind, id, 'outside/off', 'POST', {});
  },
  'outside-forbid': (_, file) => openOutsideForbid(file),
  'outside-allow': async (_, { kind, id, name }) => {
    if (await adminConfirm(`نسمح لـ ${name} ياخد طلبات برّا محافظته؟ بيوصله خبر، وهو بيشغّلها من تطبيقه.`)) await sendPartChange(kind, id, 'outside/ban', 'DELETE', {});
  },
};

document.addEventListener('click', async (event) => {
  const button = event.target.closest?.('[data-part-action]');
  const place = button?.closest('[data-file-part]');
  const run = PART_ACTIONS[button?.dataset.partAction];
  if (!place || !run || button.disabled) return;
  button.disabled = true;
  await run(button.dataset, { kind: place.dataset.fileKind, id: place.dataset.fileId, name: place.dataset.fileName });
  button.disabled = false;
});

/**
 * Before the badge is given: what is missing, in one confirming line. True to
 * go on. Nothing missing: no question.
 */
async function badgeMayBeGiven(kind, id) {
  let question = 'ما قدرنا نفحص شروط الشارة هلأ. تعطيه إياها على مسؤوليتك؟';
  try {
    const res = await adminFetch(partUrl(kind, id, 'parts'));
    const data = await res.json();
    if (res.ok && data.success) {
      if (data.badge.missing.length === 0) return true;
      question = `ناقصه: ${data.badge.missing.join('، ')}. تعطيه الشارة الزرقاء على كل حال؟`;
    }
  } catch (_) { /* asked with the question above */ }
  return adminConfirm(question);
}
