// «موعد رمز الاستلام» in the dashboard, the owner only: until when a driver on
// an old app (no box for the customer's code) may still offer on new orders,
// how many they are, and putting the day off, stopping it or starting it
// again. The server: routes/adminCodeDeadline.js.
// Uses main.js: adminFetch, adminConfirm, formatDisplayDate.
(function codeDeadline() {
  const panel = document.getElementById('codeDeadlinePanel');
  if (!panel) return;
  const stateLine = document.getElementById('codeDeadlineState');
  const countsLine = document.getElementById('codeDeadlineCounts');
  const form = document.getElementById('codeDeadlineForm');
  const input = document.getElementById('codeDeadlineDay');
  const tell = document.getElementById('codeDeadlineTell');
  const submitText = document.getElementById('codeDeadlineSubmitText');
  const stopButton = document.getElementById('codeDeadlineStop');
  const note = document.getElementById('codeDeadlineMessage');
  let current = null; // { enabled, deadline, passed, daysLeft, drivers }
  let saving = false;

  function setNote(text, tone) {
    note.textContent = text || '';
    note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  /** "10/01/2027" as "2027-01-10"; null when it is not written so. */
  function isoDay(text) {
    const match = String(text || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : null;
  }

  function daysText(days) {
    if (days <= 0) return 'اليوم';
    if (days === 1) return 'ضايل يوم واحد';
    if (days === 2) return 'ضايل يومين';
    return `ضايل ${days} ${days <= 10 ? 'أيام' : 'يوم'}`;
  }

  function show(data) {
    current = data;
    const day = data.deadline ? formatDisplayDate(data.deadline) : '';
    if (!data.enabled) {
      stateLine.dataset.state = 'off';
      stateLine.textContent = 'الإلزام موقوف: السائق اللي نسخته قديمة بيقدّم عروض عادي.';
    } else if (data.passed) {
      stateLine.dataset.state = 'passed';
      stateLine.textContent = `الموعد مرّ (${day}): السائق اللي نسخته قديمة ما بيقدر يقدّم عروض جديدة حتى يحدّث التطبيق.`;
    } else {
      stateLine.dataset.state = 'set';
      stateLine.textContent = `الموعد ${day} (${daysText(data.daysLeft)}). بعده السائق اللي نسخته قديمة ما بيقدّم عروض جديدة حتى يحدّث.`;
    }
    const { drivers } = data;
    countsLine.textContent = `السائقين: ${drivers.total}. نسخة قديمة: ${drivers.old} · نسخة جديدة: ${drivers.new} · مش معروفة: ${drivers.unknown}.`;
    submitText.textContent = data.enabled ? 'أجّل الموعد' : 'شغّله من جديد';
    stopButton.hidden = !data.enabled;
    input.value = '';
    tell.checked = false;
  }

  async function load() {
    try {
      const response = await adminFetch('/admin/code-deadline');
      if (!response.ok) throw new Error('load');
      show(await response.json());
    } catch (_) {
      countsLine.textContent = 'تعذّر التحميل. افتح الصفحة مرة أخرى.';
    }
  }

  async function save(body) {
    if (saving || !current) return;
    saving = true;
    setNote('جاري الحفظ...');
    try {
      const response = await adminFetch('/admin/code-deadline', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, seen: { enabled: current.enabled, deadline: current.deadline } }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNote(data.message || 'تعذّر الحفظ. حاول مرة أخرى.', 'error');
        return;
      }
      show(data);
      setNote(data.message, 'success');
    } catch (_) {
      setNote('تعذّر الحفظ. تحقق من الاتصال وحاول مرة أخرى.', 'error');
    } finally {
      saving = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!current) return;
    const day = isoDay(input.value);
    if (!day) {
      setNote('اكتب اليوم هيك: يوم/شهر/سنة، مثل 10/01/2027.', 'error');
      return;
    }
    const told = tell.checked ? ' وبيوصل إشعار للسائقين اللي نسختهم قديمة.' : '';
    const ok = await adminConfirm(`الموعد الجديد ${input.value.trim()}: من بدايته، السائق اللي نسخته قديمة ما بيقدّم عروض جديدة.${told} نحفظه؟`);
    if (ok) save({ action: current.enabled ? 'postpone' : 'start', day, tell: tell.checked });
  });

  stopButton.addEventListener('click', async () => {
    const ok = await adminConfirm('توقّف الإلزام؟ السائق اللي نسخته قديمة بيضل يقدّم عروض ويسلّم بدون رمز، لحد ما تشغّله من جديد.');
    if (ok) save({ action: 'stop' });
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'code-deadline') return;
    setNote('');
    load();
  });
}());
