// The day a driver's licence runs out (the owner, 2026-12-24): in his file,
// and the page «رخص السائقين» with those that ran out or will within a month.
// The server: routes/adminDriverFile.js, services/driverLicence.js.
// Uses main.js: adminFetch, adminAlert, closeListModal, escapeHtml, formatDisplayDate,
// accountChip, accountActionButton, arabicDays, searchDriverById,
// refreshDriverWaitingBadges; quick-access.js opens data-open-account.

/** «خلصت من 3 أيام» or «بتخلص بعد 12 يوم», from { state, daysLeft }. */
function licenceLeftText(licence) {
  const days = arabicDays(Math.abs(licence.daysLeft));
  if (licence.state === 'expired') return `خلصت من ${days}`;
  return licence.daysLeft === 0 ? 'بتخلص اليوم' : `بتخلص بعد ${days}`;
}

/** On top of his file: only when it ran out or soon will. */
function licenceChip(licence) {
  if (!licence || licence.state === 'ok') return '';
  return licence.state === 'expired'
    ? accountChip('رخصته خلصت: ما بتوصله طلبات', 'bad', 'id-card')
    : accountChip(`رخصته ${licenceLeftText(licence)}`, 'warn', 'id-card');
}

/** The row of his details. */
function licenceField(licence) {
  if (!licence) return ['تاريخ انتهاء الرخصة', 'مش مكتوب <small>(ما بينحسب عليه إشي)</small>'];
  const tone = { expired: 'unpaid-badge', soon: 'order-status-badge pending', ok: '' }[licence.state];
  return ['تاريخ انتهاء الرخصة', `${escapeHtml(formatDisplayDate(licence.day))} <span class="${tone}">${escapeHtml(licenceLeftText(licence))}</span>`];
}

function licenceButton(id, name, licence, label = 'تاريخ انتهاء الرخصة') {
  return accountActionButton('editDriverLicence', [id, name || '', licence?.day || ''], label, 'calendar-day');
}

/** The window that writes the day; [day]: the one on the screen. */
function openLicenceWindow(id, name, day) {
  document.getElementById('listModalTitle').textContent = 'تاريخ انتهاء الرخصة';
  document.getElementById('listModalSub').textContent = name || '';
  document.getElementById('listModalContent').innerHTML = `
    <form class="freeze-form" id="licenceForm" novalidate>
      <p class="freeze-hint">بنذكّره قبل شهر وقبل أسبوع ويومها. ومن ثاني يوم بتوقف عنه الطلبات والعروض الجديدة لحد ما تكتبوا تاريخ جديد. الطلب اللي معه بيكمّله، وحسابه ما بيتجمّد.</p>
      <div class="form-group">
        <label class="freeze-label" for="licenceDay">آخر يوم بالرخصة</label>
        <input type="date" id="licenceDay" value="${escapeHtml(day || '')}">
      </div>
      <p class="form-error" id="licenceError" role="alert"></p>
      <div class="freeze-actions">
        <button type="submit" class="action-btn success"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button>
        ${day ? '<button type="button" class="action-btn" id="licenceClear"><i class="fas fa-eraser" aria-hidden="true"></i> شيل التاريخ</button>' : ''}
      </div>
    </form>`;
  document.getElementById('listModal').classList.add('show');
  const input = document.getElementById('licenceDay');
  const error = document.getElementById('licenceError');
  let busy = false;

  async function save(value) {
    if (busy) return;
    busy = true;
    error.textContent = '';
    try {
      const res = await adminFetch(`/admin/drivers/${encodeURIComponent(id)}/licence`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ day: value, seen: day || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message);
      closeListModal();
      adminAlert(data.message);
      if (document.getElementById('page-drivers')?.classList.contains('active-page')) searchDriverById(id);
      if (document.getElementById('page-driver-licences')?.classList.contains('active-page')) loadDriverLicences();
      refreshDriverWaitingBadges();
    } catch (problem) {
      error.textContent = problem.message || 'ما قدرنا نحفظ التاريخ. جرّب كمان مرة.';
    } finally {
      busy = false;
    }
  }

  document.getElementById('licenceForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (input.value) save(input.value);
    else error.textContent = 'اختار التاريخ أول.';
  });
  document.getElementById('licenceClear')?.addEventListener('click', () => save(''));
}

function licenceRowHtml(row) {
  return `<div class="money-due-row${row.state === 'expired' ? ' is-frozen' : ''}"><div class="money-due-who">
      <strong><button type="button" class="qa-link" data-open-account="${escapeHtml(`driver:${row.id}`)}" title="افتح الملف">${escapeHtml(row.name || 'بدون اسم')}</button>${row.isNew ? ' <span class="order-status-badge pending">جديد</span>' : ''}</strong>
      <small>${row.publicId ? `ID ${escapeHtml(row.publicId)} · ` : ''}<bdi dir="ltr">${escapeHtml(row.phone || '')}</bdi></small>
      <small>${escapeHtml(formatDisplayDate(row.day))} · ${escapeHtml(licenceLeftText(row))}</small>
    </div><div class="demo-kit-actions">${licenceButton(row.id, row.name, row, 'اكتب التاريخ الجديد')}</div></div>`;
}

let driverLicencesAsked = 0;
// The drivers marked «جديد» on the screen: «شفتهم» is about them only.
let driverLicencesNew = [];

async function loadDriverLicences() {
  const box = document.getElementById('driverLicencesList');
  if (!box) return;
  driverLicencesAsked += 1;
  const mine = driverLicencesAsked;
  try {
    const res = await adminFetch('/admin/drivers/licences');
    const data = await res.json();
    if (mine !== driverLicencesAsked) return;
    if (!res.ok || !data.success) throw new Error(data.message);
    const group = (title, rows, none) => `<h3 class="places-heading">${title} (${escapeHtml(String(rows.length))})</h3>${rows.length
      ? `<div class="money-due-list">${rows.map(licenceRowHtml).join('')}</div>`
      : `<p class="empty-state">${none}</p>`}`;
    driverLicencesNew = [...data.expired, ...data.soon].filter((row) => row.isNew).map((row) => row.id);
    box.innerHTML = `${driverLicencesNew.length ? '<div class="acct-actions"><button type="button" class="action-btn" data-licences-seen><i class="fas fa-check" aria-hidden="true"></i> شفتهم، شيل التنبيه</button></div>' : ''}
      ${group('خلصت: ما بتوصلهم طلبات', data.expired, 'ما في رخص خلصانة.')}
      ${group('بتخلص خلال شهر', data.soon, 'ما في رخص بتخلص قريب.')}
      <p class="report-sub">في ${escapeHtml(String(data.unwritten))} سائق ما إلهم تاريخ مكتوب، وما بينحسب عليهم إشي. بتقدر تطلّعهم من فلترة «السائقون».</p>`;
  } catch (error) {
    if (mine !== driverLicencesAsked) return;
    box.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّل القائمة. جرّب كمان مرة.')}</p>`;
  }
}

document.addEventListener('admin:page-open', (event) => {
  if (event.detail?.page === 'driver-licences') loadDriverLicences();
});
document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-licences-seen]') : null;
  if (!button || button.disabled) return;
  button.disabled = true;
  await adminFetch('/admin/drivers/licences/seen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ drivers: driverLicencesNew }),
  }).catch(() => {});
  loadDriverLicences();
  refreshDriverWaitingBadges();
});
