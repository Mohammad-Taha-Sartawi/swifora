// المزيد ← النسخ الاحتياطي (the owner only): green or red for the nightly
// backup, with the time and size of the last good one, grey until the server
// has news of one. Red also counts in the bell («الجديد عندك»), read again
// every ten minutes. The server: routes/adminServerHealth.js,
// services/backupStatus.js. Uses main.js: adminFetch, adminAccountRestricted,
// formatDisplayDateTime, setInlineDisplay.
(function backupStatus() {
  const line = document.getElementById('backupStatusLine');
  if (!line) return;
  const facts = document.getElementById('backupStatusFacts');
  const badge = document.getElementById('backupBadge');
  const CHECK_MS = 10 * 60 * 1000;

  function size(bytes) {
    if (!bytes) return 'مش معروف';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
    return `\u2066${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}\u2069`;
  }

  function sentence(data) {
    if (data.light === 'unknown') return 'ما في معلومات بعد. بتظهر بعد أول نسخة ليلية.';
    if (data.light === 'ok') return 'النسخ الاحتياطي ماشي منيح.';
    return {
      failed: 'آخر نسخة احتياطية ما نجحت.',
      late: `مرّ أكثر من ${data.maxAgeHours} ساعة بدون نسخة منيحة.`,
      unreadable: 'ما قدرنا نقرأ حالة النسخ الاحتياطي من السيرفر.',
    }[data.reason];
  }

  function show(data) {
    line.dataset.level = { unknown: 'none', ok: 'ok', bad: 'critical' }[data.light];
    line.textContent = data.light === 'bad'
      ? `${sentence(data)} خلّي المبرمج يشوف السيرفر.` : sentence(data);
    const rows = data.light === 'unknown' ? [] : [
      ['آخر نسخة منيحة', data.lastGoodAt ? formatDisplayDateTime(data.lastGoodAt) : 'ما في لسا'],
      ['حجمها', data.lastGoodAt ? size(data.lastGoodBytes) : '—'],
      ...(data.reason === 'failed' ? [['المحاولة اللي ما نجحت', formatDisplayDateTime(data.at)]] : []),
    ];
    facts.replaceChildren(...rows.flatMap(([name, value]) => {
      const term = document.createElement('dt');
      term.textContent = name;
      const text = document.createElement('dd');
      text.textContent = value;
      return [term, text];
    }));
    badge.textContent = data.light === 'bad' ? '1' : '0';
    setInlineDisplay(badge, data.light === 'bad');
  }

  async function load() {
    if (adminAccountRestricted()) return;
    try {
      const response = await adminFetch('/admin/server-health/backup');
      if (!response.ok) throw new Error('backup status');
      show(await response.json());
    } catch (_) {
      // What was read before stays; the first reading says it failed.
      if (!facts.childElementCount) line.textContent = 'ما قدرنا نعرف الحالة. تأكد من الإنترنت وافتح الشاشة من جديد.';
    }
  }

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'backup-status') load();
  });
  setInterval(load, CHECK_MS);
  load();
}());
