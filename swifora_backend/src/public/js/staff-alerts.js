// «التنبيهات اللي بتوصله» in the page of a staff account, and of the owner's
// own: the kinds that reach its phones and computers, and its quiet hours
// (services/staffAlertSettings.js).
// Uses main.js: adminFetch, adminAlert, adminConfirm, escapeHtml, showPopup, closeListModal.
(function staffAlerts() {
  const box = document.getElementById('staffDetailAlerts');
  if (!box) return;
  let account = null;

  function draw() {
    const { kinds, quietHours } = account.alerts;
    const off = kinds.filter((kind) => !kind.on);
    const heard = kinds.length ? `${kinds.length - off.length} من ${kinds.length} نوع بيوصل${account.isOwner ? 'ك' : 'ه'}` : 'ما في تنبيهات للي مسموح إله.';
    box.innerHTML = `
      <section class="staff-detail-section">
        <div class="staff-detail-section-head"><h3 data-help-part="staff-alerts"><i class="fas fa-bell" aria-hidden="true"></i> التنبيهات</h3>
          <button type="button" class="staff-btn" data-alerts-edit><i class="fas fa-pen" aria-hidden="true"></i> تعديل</button></div>
        <p class="staff-muted">${heard}${off.length ? `. مطفي: ${off.map((kind) => escapeHtml(kind.title)).join('، ')}` : ''}</p>
        <p class="staff-muted">ساعات الهدوء: ${quietHours ? `من <b dir="ltr">${escapeHtml(quietHours.from)}</b> لـ <b dir="ltr">${escapeHtml(quietHours.to)}</b>` : 'بدون'}</p>
      </section>`;
  }

  function openEditor() {
    const opened = account;
    const { kinds, quietHours } = opened.alerts;
    document.getElementById('listModalTitle').textContent = 'التنبيهات اللي بتوصل';
    document.getElementById('listModalSub').textContent = opened.fullName || '';
    document.getElementById('listModalContent').innerHTML = `
      <form class="freeze-form" id="staffAlertsForm" novalidate>
        <p class="freeze-hint">المعلّم بيوصل تلفونه وكمبيوتره. هون بس التنبيهات عن الإشي المسموح إله. اللي بتطفيه بيضل يبين رقمه بالجرس جوّا اللوحة. العادي: كلهم شغّالين وبدون ساعات هدوء.</p>
        <div class="staff-alert-kinds">${kinds.map((kind) => `
          <label class="staff-check"><input type="checkbox" name="alertKind" value="${escapeHtml(kind.kind)}"${kind.on ? ' checked' : ''}> <span>${escapeHtml(kind.title)}${kind.critical ? '<small class="staff-perm-help">مهم: إذا طفّيته ممكن يصير إشي بالسيرفر وما تعرف.</small>' : ''}</span></label>`).join('')}</div>
        <div class="form-group staff-quiet">
          <label class="checkbox-line"><input type="checkbox" id="staffQuietOn"${quietHours ? ' checked' : ''}> ساعات هدوء كل يوم (ما بيرن إشي، والجرس بيضل يجمّع)</label>
          <div id="staffQuietTimes" class="staff-quiet-times"${quietHours ? '' : ' hidden'}>
            <label>من <input type="time" id="staffQuietFrom" value="${escapeHtml(quietHours?.from || '22:00')}"></label>
            <label>لـ <input type="time" id="staffQuietTo" value="${escapeHtml(quietHours?.to || '07:00')}"></label>
            <small>بتوقيت فلسطين، وبيزبط بعد نص الليل.</small>
            ${opened.isOwner ? `<label class="checkbox-line"><input type="checkbox" id="staffQuietCritical"${quietHours?.critical ? ' checked' : ''}> سكّت بهالساعات كمان تنبيهات السيرفر والنسخ الاحتياطي وتغيير كلمة سرّك</label>` : ''}
          </div>
        </div>
        <p class="form-error" id="staffAlertsError" role="alert"></p>
        <div class="freeze-actions"><button type="submit" class="action-btn success"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button></div>
      </form>`;
    showPopup(document.getElementById('listModal'));
    const form = document.getElementById('staffAlertsForm');
    const error = document.getElementById('staffAlertsError');
    const quietOn = document.getElementById('staffQuietOn');
    quietOn.addEventListener('change', () => { document.getElementById('staffQuietTimes').hidden = !quietOn.checked; });
    let busy = false;

    async function save(sure = false) {
      const response = await adminFetch(`/admin/staff-access/${encodeURIComponent(opened.id)}/alerts`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          off: [...form.querySelectorAll('input[name="alertKind"]')].filter((input) => !input.checked).map((input) => input.value),
          quietHours: quietOn.checked ? {
            from: document.getElementById('staffQuietFrom').value,
            to: document.getElementById('staffQuietTo').value,
            critical: document.getElementById('staffQuietCritical')?.checked === true,
          } : null,
          seen: { off: kinds.filter((kind) => !kind.on).map((kind) => kind.kind), quietHours },
          sure,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (data.code === 'SURE') return await adminConfirm(data.message) ? save(true) : null;
      if (!response.ok || !data.success) throw new Error(data.message);
      return data;
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      error.textContent = '';
      try {
        const data = await save();
        if (!data) return;
        closeListModal();
        adminAlert(data.message);
        document.dispatchEvent(new CustomEvent('admin:staff-reload'));
      } catch (problem) {
        error.textContent = problem.message || 'ما قدرنا نحفظ التنبيهات. جرّب كمان مرة.';
      } finally {
        busy = false;
      }
    });
  }

  box.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-alerts-edit]')) openEditor();
  });
  document.addEventListener('admin:staff-detail', (event) => {
    account = event.detail;
    draw();
  });
}());
