// Old accounts' email confirmation («تأكيد البريد»): how many old
// accounts have not confirmed, and the owner's day from which they must.
// The server: routes/adminEmailConfirmation.js, services/oldAccountsEmail.js.
// Uses main.js: adminFetch, adminConfirm, formatDisplayDate.
(function oldAccountsEmail() {
  if (!document.getElementById('emailConfirmPanel')) return;

  const countsLine = document.getElementById('emailConfirmCounts');
  const deadlineLine = document.getElementById('emailConfirmState');
  const form = document.getElementById('emailConfirmForm');
  const input = document.getElementById('emailConfirmDeadline');
  const clearButton = document.getElementById('emailConfirmClear');
  const note = document.getElementById('emailConfirmMessage');
  let current = null; // { deadline, counts }
  let saving = false;

  const WEEKDAY = new Intl.DateTimeFormat('ar-u-nu-latn', { weekday: 'long', timeZone: 'Asia/Hebron' });

  function setNote(text, tone) {
    note.textContent = text || '';
    note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  // "13/12/2026" (also 13-12-2026 or 13.12.2026) as "2026-12-13"; null when it is not a real day.
  function isoDay(text) {
    const match = String(text || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!match) return null;
    const [day, month, year] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function show(data) {
    current = data;
    const counts = data.counts || {};
    const total = Number(counts.total) || 0;
    countsLine.textContent = total
      ? `حسابات قديمة لسا ما أكّدت إيميلها: ${total} (زبائن ${counts.customer || 0}، سائقين ${counts.provider || 0}، متاجر ${counts.store || 0}).`
      : 'كل الحسابات القديمة أكّدت إيميلها.';
    if (!data.deadline) {
      deadlineLine.textContent = 'ما في موعد: بيطلعلهم طلب التأكيد بس، وما حدا ممنوع من إشي.';
      deadlineLine.dataset.state = 'off';
      input.value = '';
    } else {
      const day = `${WEEKDAY.format(new Date(data.deadline))} ${formatDisplayDate(data.deadline)}`;
      const passed = new Date(data.deadline).getTime() <= Date.now();
      deadlineLine.textContent = passed
        ? `الموعد مرّ (${day}): الحساب القديم اللي لسا ما أكّد إيميله بيتفرّج بس، وما بيطلب ولا بيشتغل لحد ما يأكّده.`
        : `الموعد: ${day}. لحد هداك اليوم بيطلعلهم طلب التأكيد بس، ومن بدايته اللي ما أكّد بيتفرّج وما بيطلب.`;
      deadlineLine.dataset.state = passed ? 'passed' : 'set';
      input.value = formatDisplayDate(data.deadline);
    }
    clearButton.hidden = !data.deadline;
  }

  async function load() {
    try {
      const response = await adminFetch('/admin/email-confirmation');
      if (!response.ok) throw new Error('load');
      show(await response.json());
    } catch {
      countsLine.textContent = 'ما قدرنا نحمّل. افتح الصفحة كمان مرة.';
    }
  }

  async function save(deadline) {
    if (saving) return;
    saving = true;
    setNote('جاري الحفظ...');
    try {
      const response = await adminFetch('/admin/email-confirmation', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNote(data.message || 'ما انحفظ. جرّب كمان مرة.', 'error');
        return;
      }
      show(data);
      setNote(data.message || 'انحفظ.', 'success');
    } catch {
      setNote('ما انحفظ. تأكد من الإنترنت وجرّب كمان مرة.', 'error');
    } finally {
      saving = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const day = isoDay(input.value);
    if (!day) {
      setNote('اكتب الموعد هكذا: يوم/شهر/سنة، مثل 10/01/2027.', 'error');
      return;
    }
    const ok = await adminConfirm(`من بداية ${input.value.trim()}، كل حساب قديم لسا ما أكّد إيميله بيتفرّج بس، وما بيطلب ولا بيشتغل لحد ما يأكّده. تأكّد أن نسخة التطبيق الجديدة نزلت على المتاجر قبل هذا اليوم. نحفظ الموعد؟`);
    if (ok) save(day);
  });

  clearButton.addEventListener('click', async () => {
    const ok = await adminConfirm('نلغي الموعد؟ الحسابات القديمة بيضل يطلعلها طلب التأكيد بس، وما حدا بينمنع.');
    if (ok) save(null);
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'email-confirm') load();
  });
})();
