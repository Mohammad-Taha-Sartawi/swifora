// The governorate of a driver or a store (the owner, 2026-12-25): they cannot
// change it themselves, the team does, with a reason. An account that has a
// rep leaves him at that moment, so whoever saves is told first. Here: the
// reason and the warning in the edit forms, the window «غيّر المحافظة», and
// «المحافظة والمندوب» of a file (whose he is, and every change there was).
// The server: services/governorateRoutes.js, services/governorateChanges.js.
// Uses main.js: adminFetch, adminAccount, adminAlert, adminAreaNatives,
// adminCan, accountActionButton, accountFields, accountFileShown,
// accountSection, afterStoreChange, ensureAdminAreasLoaded, escapeHtml,
// formatDisplayDateTime, inlineAreaOptions, inlineGovernorateOptions,
// searchDriverById; order-window.js: openActionPopup; reps.js: giveToRep,
// openRep.
const GOVERNORATE_PATHS = Object.freeze({ driver: 'drivers', store: 'stores' });
const GOVERNORATE_REASON_MIN = 3;
const GOVERNORATE_FAILED = 'ما في اتصال. تأكد من الإنترنت وجرّب كمان مرة.';

/** { ok, status, ... } of GET or PUT /admin/{side}/:id/governorate. */
async function askGovernorate(side, id, body) {
  try {
    const res = await adminFetch(`/admin/${GOVERNORATE_PATHS[side]}/${encodeURIComponent(id)}/governorate`, body && {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ...data, ok: res.ok && data.success === true, message: data.message || 'ما زبط. جرّب كمان مرة.' };
  } catch (_) {
    return { ok: false, message: GOVERNORATE_FAILED };
  }
}

const governorateWarning = (name) => `تابع للمندوب ${name}. لما تحفظ بيبطّل تابع له، وبينحسب ل${name} لحد اليوم بس. ولو رجع لمحافظته ما بيرجع له لحاله.`;

// ---- The reason and the warning, in a form that has a governorate ----

// By the form's prefix: { side, id, from, rep, asked }. rep: undefined until
// it is known, null for none.
const governorateForms = new Map();

/** The box that opens when another governorate is chosen; [prefix] names its fields. */
function governorateChangeBox(prefix) {
  return `<div class="gov-change form-group full-width" id="${prefix}GovernorateChange" hidden>
      <label for="${prefix}GovernorateReason">سبب تغيير المحافظة</label>
      <input id="${prefix}GovernorateReason" type="text" maxlength="300" autocomplete="off" dir="auto">
      <p class="gov-warning" id="${prefix}GovernorateWarning" role="status"></p>
    </div>`;
}

const governoratePart = (prefix, name) => document.getElementById(`${prefix}Governorate${name}`);

/** Whether the form [prefix] would move the account to another governorate. */
function governorateMoves(prefix) {
  const { from } = governorateForms.get(prefix) || {};
  const chosen = governoratePart(prefix, '')?.value || '';
  return Boolean(from && chosen && chosen !== from);
}

function drawGovernorateChange(prefix) {
  const form = governorateForms.get(prefix);
  const box = governoratePart(prefix, 'Change');
  if (!form || !box) return;
  const moves = governorateMoves(prefix);
  box.hidden = !moves;
  governoratePart(prefix, 'Warning').textContent = moves && form.rep ? governorateWarning(form.rep.name) : '';
}

/**
 * Follows the governorate of the form [prefix] (its select is
 * «<prefix>Governorate»), opened on the account [id] of [side] in [from].
 */
function watchGovernorateChange(prefix, { side, id, from }) {
  const form = { side, id: String(id), from: from || '', rep: undefined };
  governorateForms.set(prefix, form);
  governoratePart(prefix, 'Reason').value = '';
  drawGovernorateChange(prefix);
  const select = governoratePart(prefix, '');
  // The store's form is the same one each time it opens.
  if (select.dataset.governorateWatched) return;
  select.dataset.governorateWatched = '1';
  select.addEventListener('change', async () => {
    drawGovernorateChange(prefix);
    const mine = governorateForms.get(prefix);
    if (!governorateMoves(prefix) || mine.rep !== undefined) return;
    const answer = await askGovernorate(mine.side, mine.id);
    // Not known: the server says it when he saves (governorateRefused).
    if (!answer.ok || governorateForms.get(prefix) !== mine) return;
    mine.rep = answer.rep;
    drawGovernorateChange(prefix);
  });
}

/** What the form [prefix] sends about it: {}, the reason, or { error }. */
function governorateChangeSent(prefix) {
  if (!governorateMoves(prefix)) return {};
  const reason = governoratePart(prefix, 'Reason').value.trim();
  if (reason.length < GOVERNORATE_REASON_MIN) {
    governoratePart(prefix, 'Reason').focus();
    return { error: 'اكتب سبب تغيير المحافظة.' };
  }
  return { governorateReason: reason, ...(governorateForms.get(prefix).rep ? { leaveRep: true } : {}) };
}

/** The server knew of a rep the form did not: said there, and saving again goes on. */
function governorateRefused(prefix, answer) {
  if (answer.code !== 'LEAVES_REP' || !answer.rep) return;
  const form = governorateForms.get(prefix);
  if (!form) return;
  form.rep = answer.rep;
  drawGovernorateChange(prefix);
}

// ---- «غيّر المحافظة» ----

/** The file on the screen, read again. */
function governorateSaved(side, id) {
  if (side === 'store') {
    if (accountFileShown('store')) afterStoreChange(id);
  } else if (accountFileShown('driver')) searchDriverById(id);
}

async function openGovernorateChange(side, id) {
  const [now] = await Promise.all([askGovernorate(side, id), ensureAdminAreasLoaded()]);
  if (!now.ok) { adminAlert(now.message); return; }
  const popup = openActionPopup(`غيّر محافظة ${now.name}`, `
    <form class="payment-code-form reps-form gov-form" novalidate>
      <div class="gov-pair">
        <div class="form-group"><label for="govNow">من</label><input id="govNow" type="text" value="${escapeHtml(now.governorate || 'مش محدد')}" readonly></div>
        <div class="form-group"><label for="govMoveGovernorate">لأي محافظة؟</label><select id="govMoveGovernorate">${inlineGovernorateOptions('', now.governorate)}</select></div>
      </div>
      <div class="form-group"><label for="govMoveArea">القرية / المدينة</label><select id="govMoveArea" disabled>${inlineAreaOptions('', '')}</select></div>
      <div class="form-group"><label for="govMoveReason">السبب</label><input id="govMoveReason" type="text" maxlength="300" autocomplete="off" dir="auto"></div>
      <p class="gov-warning" id="govMoveWarning" role="note">${now.rep ? escapeHtml(governorateWarning(now.rep.name)) : ''}</p>
      ${side === 'store' ? '<p class="reps-note">موقعه على الخريطة بيضل زي ما هو: إذا نقل، غيّره من «تعديل البيانات».</p>' : ''}
      <p class="form-error" role="alert"></p>
      <button type="submit" class="reps-btn is-main"><i class="fas fa-check" aria-hidden="true"></i> <span>احفظ التغيير</span></button>
    </form>`);
  const form = popup.content.querySelector('form');
  const [governorate, area, reason] = ['govMoveGovernorate', 'govMoveArea', 'govMoveReason'].map((name) => document.getElementById(name));
  const error = form.querySelector('.form-error');
  const press = form.querySelector('button[type="submit"]') || form.querySelector('.reps-btn');
  let { rep } = now;
  governorate.addEventListener('change', () => {
    area.innerHTML = inlineAreaOptions(governorate.value, '');
    area.disabled = governorate.value === '';
  });
  form.addEventListener('input', () => { error.textContent = ''; });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (press.disabled) return;
    const why = reason.value.trim();
    error.textContent = !governorate.value || !area.value ? 'اختار المحافظة والقرية أو المدينة.' : why.length < GOVERNORATE_REASON_MIN ? 'اكتب السبب.' : '';
    if (error.textContent) return;
    press.disabled = true;
    const answer = await askGovernorate(side, id, { governorate: governorate.value, area: area.value, governorateReason: why, ...(rep ? { leaveRep: true } : {}) });
    press.disabled = false;
    if (answer.ok) {
      if (form.isConnected) popup.close();
      adminAlert(answer.message);
      governorateSaved(side, id);
      return;
    }
    // Linked to a rep since the window opened: said, and saving again goes on.
    if (answer.code === 'LEAVES_REP' && answer.rep) {
      rep = answer.rep;
      document.getElementById('govMoveWarning').textContent = governorateWarning(rep.name);
    }
    if (!form.isConnected) { adminAlert(answer.message); return; }
    error.textContent = answer.message;
    popup.overlay.dataset.dirty = '1';
  });
  governorate.focus();
}

// ---- «المحافظة والمندوب» of a file ----

/** «نابلس · حوارة», or once when the town is called as its governorate. */
function governoratePlace(governorate, area) {
  const town = adminAreaNatives[`${governorate}|${area}`] || area;
  return [...new Set([governorate, town].filter(Boolean))].join(' · ') || 'مش محدد';
}

function governorateLogRow(change) {
  return `<li class="gov-log">
      <span>من <strong>${escapeHtml(change.from)}</strong> إلى <strong>${escapeHtml(change.to)}</strong></span>
      <small>${escapeHtml(formatDisplayDateTime(change.at))}${change.byName ? ` · غيّرها ${escapeHtml(change.byName)}` : ''}</small>
      <small>السبب: ${escapeHtml(change.reason)}</small>
      ${change.repName ? `<small>انتهت تبعيته للمندوب ${escapeHtml(change.repName)}</small>` : ''}
    </li>`;
}

function governorateSection(side, id) {
  return accountSection({
    key: 'governorate',
    icon: 'location-dot',
    title: 'المحافظة والمندوب',
    note: 'ما بيقدر يغيّر محافظته لحاله من التطبيق',
    fields: `<div data-governorate-of="${escapeHtml(side)}" data-id="${escapeHtml(id)}"><p class="acct-notes-empty">جاري التحميل...</p></div>`,
  });
}

function governorateHtml(side, id, { governorate, area, rep, changes }) {
  const name = rep && (adminCan('reps.view')
    ? `<button type="button" class="qa-link" data-open-rep="${escapeHtml(rep.id)}" title="افتح المندوب">${escapeHtml(rep.name)}</button>`
    : escapeHtml(rep.name));
  // Staff of one governorate have no other to move it to.
  const his = adminAccount.governorates;
  const buttons = [
    his.length === 0 || his.some((one) => one !== governorate) ? accountActionButton('changeGovernorate', [side, id], 'غيّر المحافظة', 'location-dot', 'edit') : '',
    // A forgotten code, or an account from before the reps: the owner's.
    !rep && governorate && adminAccount.isOwner === true ? accountActionButton('giveAccountRep', [side, id], 'ضيفه لمندوب', 'user-plus') : '',
  ].filter(Boolean);
  return `${accountFields([
    ['محافظته', escapeHtml(governoratePlace(governorate, area))],
    ['المندوب', rep ? `${name}${rep.since ? `<br><small>من ${escapeHtml(formatDisplayDateTime(rep.since))}</small>` : ''}` : 'ما إله مندوب'],
  ])}
    ${changes.length ? `<h6>تغييرات محافظته</h6><ol class="reps-list gov-list">${changes.map(governorateLogRow).join('')}</ol>` : ''}
    <div class="acct-actions">${buttons.join('')}</div>`;
}

async function loadGovernorate(container) {
  const box = container.querySelector('[data-governorate-of]');
  if (!box) return;
  const { governorateOf: side, id } = box.dataset;
  // The village by its name: the file shows without the places when they do not come.
  const [answer] = await Promise.all([askGovernorate(side, id), Promise.resolve(ensureAdminAreasLoaded()).catch(() => {})]);
  box.innerHTML = answer.ok ? governorateHtml(side, id, answer) : `<p class="acct-notes-empty">${escapeHtml(answer.message)}</p>`;
}

/** «ضيفه لمندوب»: the running reps of its governorate now, to choose from. */
async function openGiveAccountRep(side, id) {
  const now = await askGovernorate(side, id);
  if (!now.ok) { adminAlert(now.message); return; }
  if (await giveToRep({ side, accountId: id, name: now.name }, now.governorate)) governorateSaved(side, id);
}

document.addEventListener('click', (event) => {
  const press = event.target.closest?.('[data-open-rep]');
  if (press) openRep(press.dataset.openRep);
});
