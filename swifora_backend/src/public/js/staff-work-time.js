// «دوامه باللوحة» in the page of a staff account: the days and hours he may
// use the dashboard, and the last day of his account (services/staffWorkTime.js).
// Uses main.js: adminFetch, adminAlert, escapeHtml, formatDisplayDate, showPopup, closeListModal,
// renderHoursEditor, readHoursEditor, STORE_WEEKDAYS.
(function staffWorkTime() {
  const box = document.getElementById('staffDetailWork');
  if (!box) return;
  let account = null;

  function hoursLines(hours) {
    if (!hours) return '<p class="staff-muted">بدون ساعات: بيدخل بأي وقت.</p>';
    return `<ul class="staff-hours">${hours.map((ranges, day) => `<li><span>${escapeHtml(STORE_WEEKDAYS[day])}</span><b dir="ltr">${ranges.length
      ? ranges.map(({ from, to }) => `${escapeHtml(from)}–${escapeHtml(to)}`).join(' ، ') : '<span class="staff-muted">عطلة</span>'}</b></li>`).join('')}</ul>`;
  }

  function draw() {
    if (account.isOwner) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `
      <section class="staff-detail-section">
        <div class="staff-detail-section-head"><h3 data-help-part="staff-work-time"><i class="fas fa-business-time" aria-hidden="true"></i> دوامه باللوحة</h3>
          <button type="button" class="staff-btn" data-work-time-edit><i class="fas fa-pen" aria-hidden="true"></i> تعديل</button></div>
        ${hoursLines(account.workHours)}
        <p class="staff-muted">آخر يوم: ${account.lastWorkDay ? escapeHtml(formatDisplayDate(account.lastWorkDay)) : 'بدون (الحساب شغّال لحد ما توقفه)'}</p>
      </section>`;
  }

  function openEditor() {
    const opened = account;
    document.getElementById('listModalTitle').textContent = 'دوام الموظف باللوحة';
    document.getElementById('listModalSub').textContent = opened.fullName || '';
    document.getElementById('listModalContent').innerHTML = `
      <form class="freeze-form" id="staffWorkForm" novalidate>
        <p class="freeze-hint">برّا هالساعات ما بيقدر يدخل اللوحة، واللوحة المفتوحة عنده بتسكّر لحالها (بيجيه تحذير قبل 10 دقايق)، وما بيوصل تلفونه تنبيهات، والمحادثة اللي ماسكها بترجع لغيره. العادي: بدون ساعات وبدون آخر يوم.</p>
        <div id="staffWorkHours"></div>
        <div class="form-group">
          <label class="freeze-label" for="staffLastDay">آخر يوم إله (اختياري)</label>
          <input type="date" id="staffLastDay" value="${escapeHtml(opened.lastWorkDay || '')}">
          <small>بيشتغل فيه لنص الليل، وبعدها حسابه بيوقف لحاله. إذا غيّرت التاريخ بعدين بيرجع يشتغل.</small>
        </div>
        <p class="form-error" id="staffWorkError" role="alert"></p>
        <div class="freeze-actions"><button type="submit" class="action-btn success"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button></div>
      </form>`;
    const hoursBox = document.getElementById('staffWorkHours');
    renderHoursEditor(hoursBox, opened.workHours, {
      note: 'الوقت بتوقيت فلسطين. لدوام بعد نص الليل اكتب مثلاً من 18:00 لـ 02:00. ليوم كامل: من 00:00 لـ 12:00 والفترة الثانية من 12:00 لـ 00:00.',
    });
    showPopup(document.getElementById('listModal'));
    const error = document.getElementById('staffWorkError');
    let busy = false;
    document.getElementById('staffWorkForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const read = readHoursEditor(hoursBox);
      const noHours = hoursBox.querySelector('[data-hours-none]').checked;
      if (read.error || (!read.hours && !noHours)) {
        error.textContent = read.error || 'اكتب دوام يوم واحد على الأقل، أو علّم «بلا ساعات دوام».';
        return;
      }
      busy = true;
      error.textContent = '';
      try {
        const response = await adminFetch(`/admin/staff-access/${encodeURIComponent(opened.id)}/work-time`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workHours: read.hours,
            lastWorkDay: document.getElementById('staffLastDay').value,
            seen: { workHours: opened.workHours, lastWorkDay: opened.lastWorkDay },
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message);
        closeListModal();
        adminAlert(data.message);
        // The page of the account reads itself again (js/staff.js).
        document.dispatchEvent(new CustomEvent('admin:staff-reload'));
      } catch (problem) {
        error.textContent = problem.message || 'ما قدرنا نحفظ الدوام. جرّب كمان مرة.';
      } finally {
        busy = false;
      }
    });
  }

  box.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-work-time-edit]')) openEditor();
  });
  document.addEventListener('admin:staff-detail', (event) => {
    account = event.detail;
    draw();
  });
}());
