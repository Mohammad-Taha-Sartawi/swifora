// How much of «لا أستطيع التوصيل» a driver used, in his file (the owner,
// 2026-12-24): how many count now, when they stop counting, and «صفّر
// العدّاد». The server: services/deliveryReturns.js.
// Uses main.js: adminFetch, adminPrompt, adminAlert, escapeHtml,
// formatDisplayDateTime, accountSection.

function cannotDeliverSection(id) {
  return accountSection({
    key: 'cannot-deliver',
    icon: 'ban',
    title: '«لا أستطيع التوصيل»',
    fields: `<div data-cannot-deliver="${escapeHtml(id)}"><p class="acct-notes-empty">جاري التحميل...</p></div>`,
  });
}

/** The count in words, with when it goes down. */
function cannotDeliverHtml(data, id) {
  const at = (value) => escapeHtml(formatDisplayDateTime(value));
  const days = Number(data.days) * 24 * 60 * 60 * 1000;
  const lines = [`<p><strong>استعمل ${escapeHtml(data.used)} من ${escapeHtml(data.limit)}</strong> <small>خلال ${escapeHtml(data.days)} يوم</small></p>`];
  if (data.backAt) lines.push(`<p class="acct-hint">خلصوا مراته، والزر مخفي من عنده. بيرجعله لحاله ${at(data.backAt)}.</p>`);
  if (data.used > 0) {
    lines.push(`<ul class="acct-plain-list">${data.at.map((moment) => `<li>${at(moment)} <small>(بتنزل من العدّ ${at(new Date(new Date(moment).getTime() + days))})</small></li>`).join('')}</ul>`);
    lines.push(`<div class="acct-actions"><button type="button" class="action-btn" data-cannot-deliver-restart="${escapeHtml(id)}"><i class="fas fa-rotate-left" aria-hidden="true"></i> صفّر العدّاد</button></div>`);
  }
  return lines.join('');
}

async function loadCannotDeliver(container) {
  const box = container.querySelector('[data-cannot-deliver]');
  if (!box) return;
  const id = box.dataset.cannotDeliver;
  try {
    const res = await adminFetch(`/admin/drivers/${encodeURIComponent(id)}/cannot-deliver`);
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error('load');
    box.innerHTML = cannotDeliverHtml(data, id);
  } catch (_) {
    box.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل العدّاد. افتح الملف كمان مرة.</p>';
  }
}

document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-cannot-deliver-restart]') : null;
  if (!button) return;
  const box = button.closest('[data-cannot-deliver]');
  const reason = await adminPrompt('ليش بدك تصفّر العدّاد؟ اللي استعملهم قبل بيضلوا بالسجل، بس ما بينحسبوا عليه.');
  if (reason === null) return;
  button.disabled = true;
  try {
    const res = await adminFetch(`/admin/drivers/${encodeURIComponent(button.dataset.cannotDeliverRestart)}/cannot-deliver/restart`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: String(reason).trim() }),
    });
    const data = await res.json().catch(() => ({}));
    await adminAlert(data.message || 'ما قدرنا نصفّر العدّاد. جرّب كمان مرة.');
  } catch (_) {
    await adminAlert('ما قدرنا نصفّر العدّاد. جرّب كمان مرة.');
  }
  button.disabled = false;
  loadCannotDeliver(box.parentElement);
});
