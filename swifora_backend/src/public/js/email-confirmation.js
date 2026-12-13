// Old accounts' email confirmation in the settings page: how many old
// accounts have not confirmed, and the owner's day from which they must.
// The server: routes/adminEmailConfirmation.js, services/oldAccountsEmail.js.
// Uses main.js: adminFetch, adminConfirm, formatDisplayDate.
(function oldAccountsEmail() {
  const row = document.getElementById('emailConfirmRow');
  if (!row) return;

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
      ? `حسابات قديمة لم تؤكّد بريدها: ${total} (زبائن ${counts.customer || 0}، سائقون ${counts.provider || 0}، متاجر ${counts.store || 0}).`
      : 'كل الحسابات القديمة أكّدت بريدها.';
    if (!data.deadline) {
      deadlineLine.textContent = 'لا يوجد موعد: يُطلب منهم التأكيد بلطف فقط، بدون أي منع.';
      deadlineLine.dataset.state = 'off';
      input.value = '';
    } else {
      const day = `${WEEKDAY.format(new Date(data.deadline))} ${formatDisplayDate(data.deadline)}`;
      const passed = new Date(data.deadline).getTime() <= Date.now();
      deadlineLine.textContent = passed
        ? `الموعد مرّ (${day}): الحساب القديم الذي لم يؤكّد بريده يتصفّح فقط حتى يؤكّده.`
        : `الموعد: ${day}. حتى ذلك يُطلب منهم التأكيد بلطف، ومن بدايته يتصفّح فقط من لم يؤكّد.`;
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
      countsLine.textContent = 'تعذّر التحميل. افتح الصفحة مرة أخرى.';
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
        setNote(data.message || 'تعذّر الحفظ. حاول مرة أخرى.', 'error');
        return;
      }
      show(data);
      setNote(data.message || 'تم الحفظ.', 'success');
    } catch {
      setNote('تعذّر الحفظ. تحقق من الاتصال وحاول مرة أخرى.', 'error');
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
    const ok = await adminConfirm(`من بداية ${input.value.trim()}، كل حساب قديم لم يؤكّد بريده يتصفّح فقط حتى يؤكّده. تأكّد أن نسخة التطبيق الجديدة نزلت على المتاجر قبل هذا اليوم. نحفظ الموعد؟`);
    if (ok) save(day);
  });

  clearButton.addEventListener('click', async () => {
    const ok = await adminConfirm('إلغاء الموعد؟ الحسابات القديمة يُطلب منها التأكيد بلطف فقط، ولا يُمنع أحد.');
    if (ok) save(null);
  });

  row.addEventListener('toggle', () => {
    if (row.open) load();
  });
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'settings' && row.open) load();
  });
  if (current === null && row.open) load();
})();
