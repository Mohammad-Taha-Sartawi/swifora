// A freeze for some days beside the open one (the owner, 2026-12-24): the
// choice in the freeze window, until when and by whom in the file, and
// changing the end. «تفعيل» ends it now, as always.
// The server: services/timedFreeze.js.
// Uses main.js: adminFetch, adminAlert, escapeHtml, formatDisplayDateTime,
// accountActionButton, closeListModal, showPopup, FREEZE_KINDS.
const FREEZE_MAX_DAYS = 365;
const FREEZE_DAY_MS = 24 * 60 * 60 * 1000;

/** The choice: open (as always), or for some days; [open]: what open means here. */
function freezeLengthFields(days = '', open = 'مفتوح: لحد ما نشغّله إحنا') {
  return `<fieldset class="freeze-blocks freeze-length">
        <legend class="freeze-label" data-help-part="freeze-length">لأي وقت؟</legend>
        <label><input type="radio" name="freezeLength" value="open"${days ? '' : ' checked'}> ${escapeHtml(open)}</label>
        <label><input type="radio" name="freezeLength" value="days"${days ? ' checked' : ''}> لعدد أيام، وبعدها بيرجع لحاله</label>
        <label class="freeze-days">كم يوم من هلأ؟ <input type="text" id="freezeDays" data-number inputmode="numeric" dir="ltr" autocomplete="off" maxlength="3" value="${escapeHtml(days)}"></label>
      </fieldset>`;
}

/** What is chosen: { days: '' } for an open one, { days } or { error }. */
function chosenFreezeLength(form) {
  if (form.querySelector('input[name="freezeLength"]:checked')?.value !== 'days') return { days: '' };
  const typed = String(document.getElementById('freezeDays').value).trim().replace(/[٠-٩]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit));
  const days = /^\d{1,3}$/.test(typed) ? Number(typed) : 0;
  return days >= 1 && days <= FREEZE_MAX_DAYS ? { days } : { error: `اكتب عدد الأيام من 1 لـ ${FREEZE_MAX_DAYS}.` };
}

/** The end of the chosen length for the message's preview, or ''. */
function chosenFreezeEnd(form) {
  const { days } = chosenFreezeLength(form);
  return days ? formatDisplayDateTime(new Date(Date.now() + days * FREEZE_DAY_MS)) : '';
}

/** Typing the days picks «لعدد أيام»; every change draws the message again. */
function bindFreezeLength(form, changed) {
  form.querySelector('.freeze-length').addEventListener('input', (event) => {
    if (event.target.id === 'freezeDays') form.querySelector('input[name="freezeLength"][value="days"]').checked = true;
    changed();
  });
}

/** The rows of a frozen account's file: since when and by whom, and until when. */
function freezeTimeFields(account) {
  const { freeze } = account;
  if (!freeze) return [];
  const by = freeze.by ? ` · ${escapeHtml(freeze.by)}` : '';
  return [
    freeze.at && ['مجمّد من', `${escapeHtml(formatDisplayDateTime(freeze.at))}${by}`],
    ['التجميد لحد', freeze.until ? `${escapeHtml(formatDisplayDateTime(freeze.until))} <small>وبعدها بيرجع لحاله</small>` : 'مفتوح: لحد ما نشغّله إحنا'],
  ];
}

function freezeEndButton(kind, id, name, account) {
  if (!account.freeze?.canChange) return '';
  return accountActionButton('changeFreezeEnd', [kind, id, name || '', account.freeze.until || ''], 'غيّر مدة التجميد', 'calendar-day');
}

/** The window that changes the end; [until]: the end on the screen ('' for an open freeze). */
function openFreezeEndWindow(kind, id, name, until) {
  const config = FREEZE_KINDS[kind];
  document.getElementById('listModalTitle').textContent = 'مدة التجميد';
  document.getElementById('listModalSub').textContent = name || '';
  const left = until ? Math.max(1, Math.ceil((new Date(until) - Date.now()) / FREEZE_DAY_MS)) : '';
  document.getElementById('listModalContent').innerHTML = `
    <form class="freeze-form" id="freezeEndForm" novalidate>
      <p class="freeze-hint">${until ? `هلأ مجمّد لحد ${escapeHtml(formatDisplayDateTime(until))}.` : 'هلأ التجميد مفتوح.'} الأيام بتنعدّ من هلأ، وبيوصله الموعد الجديد. إذا بدك ترجّعه هلأ، اكبس «شغّل الحساب» بملفه.</p>
      ${freezeLengthFields(String(left))}
      <p class="form-error" id="freezeEndError" role="alert"></p>
      <div class="freeze-actions"><button type="submit" class="action-btn success" id="freezeEndSubmit"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button></div>
    </form>`;
  showPopup(document.getElementById('listModal'));
  const form = document.getElementById('freezeEndForm');
  const error = document.getElementById('freezeEndError');
  const submit = document.getElementById('freezeEndSubmit');
  bindFreezeLength(form, () => { error.textContent = ''; });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = chosenFreezeLength(form);
    if (chosen.error) {
      error.textContent = chosen.error;
      return;
    }
    submit.disabled = true;
    try {
      const res = await adminFetch(`/admin/${config.path}/${encodeURIComponent(id)}/freeze-end`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: chosen.days, seen: until || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message);
      closeListModal();
      adminAlert(data.message);
      config.refresh(id);
    } catch (problem) {
      error.textContent = problem.message || 'ما قدرنا نغيّر المدة. جرّب كمان مرة.';
      submit.disabled = false;
    }
  });
}
