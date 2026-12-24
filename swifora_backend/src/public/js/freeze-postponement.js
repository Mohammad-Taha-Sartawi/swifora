// «أجّل التجميد» (the owner, 2026-12-24): one driver or store that owes the
// platform is not frozen until a chosen day; cancelling it goes back to the
// normal rule. From the account's file, its billing page and «مين عليه».
// The server: services/freezePostponement.js. A staff member asks the owner
// each time.
// Uses main.js: adminFetch, adminPrompt, adminConfirm, adminAlert, adminCan,
// askOwnerFirst, escapeHtml, formatDisplayDate, accountFileShown.
const POSTPONE_MAX_DAYS = 30;
const POSTPONE_SIDES = Object.freeze({
  drivers: { who: 'السائق', permission: 'commissions.view', kind: 'driverPostpone' },
  stores: { who: 'المتجر', permission: 'storeBilling.view', kind: 'storePostpone' },
});

/** «تأجّل تجميده لحد …، أجّله …», as safe HTML, or ''. */
function postponedText(postponed) {
  if (!postponed?.until) return '';
  return `تأجّل التجميد لحد ${escapeHtml(formatDisplayDate(postponed.until))}${postponed.by ? ` · أجّله ${escapeHtml(postponed.by)}` : ''}`;
}

/** Its buttons: put off (again), and cancel while it is put off. */
function postponeButtons(kind, id, name, postponed, className = 'action-btn') {
  if (!adminCan(POSTPONE_SIDES[kind].permission)) return '';
  const button = (mode, label, icon) => `<button type="button" class="${className}" data-freeze-postpone="${mode}" data-kind="${kind}" data-id="${escapeHtml(id)}" data-name="${escapeHtml(name || '')}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${label}</button>`;
  return button('postpone', postponed?.until ? 'غيّر التأجيل' : 'أجّل التجميد', 'hourglass-half')
    + (postponed?.until ? button('cancel', 'إلغاء التأجيل', 'rotate-left') : '');
}

(function freezePostponement() {
  let busy = false;

  async function askDays(who, name) {
    const answer = await adminPrompt(`كم يوم من اليوم بدك تأجّل تجميد ${who} ${name}؟ (من 1 لـ ${POSTPONE_MAX_DAYS})\nإذا كان مجمّد لأنه ما دفع، بينفتح حسابه لحد هداك اليوم. وبعده بيرجع النظام العادي لحاله. وبيوصله إشعار بالموعد الجديد.`);
    if (answer === null) return null;
    const days = Number(String(answer).trim().replace(/[٠-٩]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
    if (Number.isInteger(days) && days >= 1 && days <= POSTPONE_MAX_DAYS) return days;
    await adminAlert(`اكتب عدد أيام من 1 لـ ${POSTPONE_MAX_DAYS}.`);
    return null;
  }

  function refresh(kind, id) {
    const open = (page) => document.getElementById(`page-${page}`)?.classList.contains('active-page');
    if (open('money-due')) loadMoneyDue();
    // Pressed in a file too: on its page, or in a popup over another one.
    if (kind === 'drivers' && accountFileShown('driver')) searchDriverById(id);
    if (kind === 'stores' && open('store-billing')) openStoreBilling(id);
    else if (kind === 'stores' && accountFileShown('billing')) loadStoreBillingDetail(id);
    if (kind === 'stores' && accountFileShown('store')) openStoreFile(id);
  }

  async function change(mode, kind, id, name) {
    const side = POSTPONE_SIDES[kind];
    let days = 0;
    if (mode === 'postpone') {
      days = await askDays(side.who, name);
      if (days === null) return;
    } else if (!await adminConfirm(`بدك تلغي تأجيل تجميد ${side.who} ${name}؟ إذا خلص موعده الأصلي بيتجمّد خلال دقايق لحد ما يدفع.`)) return;
    const what = mode === 'cancel' ? `إلغاء تأجيل تجميد ${side.who} ${name}.` : `تأجيل تجميد ${side.who} ${name} ${days} يوم.`;
    if (await askOwnerFirst(side.kind, { targetId: id, mode, days }, what)) return;
    const res = await adminFetch(`/admin/${kind}/${encodeURIComponent(id)}/freeze-postponement`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mode === 'cancel' ? { mode } : { mode, days }),
    });
    const data = await res.json().catch(() => ({}));
    await adminAlert(data.message || 'ما قدرنا نغيّر التأجيل. جرّب كمان مرة.');
    refresh(kind, id);
  }

  document.addEventListener('click', async (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-freeze-postpone]') : null;
    if (!button || busy || !POSTPONE_SIDES[button.dataset.kind]) return;
    busy = true;
    button.disabled = true;
    try {
      await change(button.dataset.freezePostpone, button.dataset.kind, button.dataset.id, button.dataset.name);
    } catch (_) {
      await adminAlert('ما قدرنا نغيّر التأجيل. جرّب كمان مرة.');
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
}());
