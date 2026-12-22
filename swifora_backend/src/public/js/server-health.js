// الإعدادات ← السيرفر (the owner only): the server's disk, memory and
// processor, how fast the disk fills, and the banner on every page while
// one of them is running out. The server: routes/adminServerHealth.js,
// services/serverHealth.js. Uses main.js: adminFetch, adminAccountRestricted.
(function serverHealth() {
  const row = document.getElementById('serverHealthRow');
  const banner = document.getElementById('serverHealthBanner');
  if (!row || !banner) return;

  const bannerText = document.getElementById('serverHealthBannerText');
  const summary = document.getElementById('serverHealthSummary');
  const sizes = document.getElementById('serverHealthSizes');
  const refresh = document.getElementById('serverHealthRefresh');

  // The server checks itself every five minutes.
  const BANNER_CHECK_MS = 5 * 60 * 1000;
  let lastBannerCheck = 0;
  let loading = false;

  const LEVEL_LABELS = { ok: 'جيد', warning: 'تنبيه', critical: 'خطر' };
  const RESOURCE_NAMES = { disk: 'المساحة', memory: 'الذاكرة', cpu: 'المعالج' };
  const RANK = { ok: 0, warning: 1, critical: 2 };

  /** "138.0 GB" / "4.2 MB", kept left to right inside Arabic text. */
  function size(bytes) {
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = Math.max(0, Number(bytes) || 0) / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
    return `\u2066${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}\u2069`;
  }

  function days(count) {
    if (count > 3 * 365) return 'أكثر من 3 سنوات';
    const months = count > 60;
    const number = months ? Math.round(count / 30) : Math.max(1, count);
    if (number === 1) return 'يوم واحد';
    if (number === 2) return months ? 'حوالي شهرين' : 'حوالي يومين';
    const few = number <= 10;
    return `حوالي ${number} ${months ? (few ? 'أشهر' : 'شهراً') : (few ? 'أيام' : 'يوماً')}`;
  }

  function showMeter(resource, data, detail) {
    const meter = document.getElementById(`serverHealth-${resource}`);
    const percent = Math.round(data.percent);
    meter.dataset.level = data.level;
    meter.querySelector('progress').value = Math.min(100, percent);
    meter.querySelector('.server-meter-percent').textContent = `${percent}%`;
    meter.querySelector('.server-meter-level').textContent = LEVEL_LABELS[data.level] || '';
    meter.querySelector('.server-meter-detail').textContent = detail;
  }

  function growthText(growth) {
    if (!growth) return 'يظهر بعد 3 أيام من القياس';
    if (growth.daysLeft === null || growth.bytesPerDay < 1024 * 1024) return 'لا يوجد نمو يُذكر';
    if (growth.daysLeft === 0) return `${size(growth.bytesPerDay)} في اليوم، وقد وصلت إلى حد الخطر`;
    return `${size(growth.bytesPerDay)} في اليوم، وتصل إلى حد الخطر بعد ${days(growth.daysLeft)}`;
  }

  function showSizes(data) {
    const known = (bytes) => (bytes === null ? 'تعذّر القياس' : size(bytes));
    const lines = [
      ['قاعدة البيانات (وفيها صور المحادثات وإثبات التسليم)', known(data.databaseBytes)],
      ['ملفات الصور ووثائق السائقين', known(data.filesBytes)],
      ['نمو المساحة المستخدمة', growthText(data.growth)],
    ];
    sizes.replaceChildren(...lines.flatMap(([name, value]) => {
      const term = document.createElement('dt');
      term.textContent = name;
      const text = document.createElement('dd');
      text.textContent = value;
      return [term, text];
    }));
  }

  function show(data) {
    showMeter('disk', data.disk, `المستخدم ${size(data.disk.used)} من ${size(data.disk.total)}، والباقي ${size(data.disk.free)}`);
    showMeter('memory', data.memory, `المستخدم ${size(data.memory.used)} من ${size(data.memory.total)}، والباقي ${size(data.memory.free)}`);
    showMeter('cpu', data.cpu, `متوسط آخر ربع ساعة (عدد الأنوية ${data.cpu.cores}). فوق 100% يعني أن الطلبات تنتظر دورها`);
    showSizes(data);
    const worst = ['disk', 'memory', 'cpu'].reduce((level, key) => (RANK[data[key].level] > RANK[level] ? data[key].level : level), 'ok');
    summary.dataset.level = worst;
    summary.textContent = {
      ok: 'السيرفر بوضع جيد.',
      warning: 'أحد الموارد يقترب من الامتلاء.',
      critical: 'أحد الموارد وصل إلى حد الخطر، ويحتاج تدخلاً الآن.',
    }[worst];
  }

  function showBanner(alerts) {
    const list = Array.isArray(alerts) ? alerts : [];
    banner.hidden = list.length === 0;
    if (!list.length) return;
    banner.dataset.level = list.some((alert) => alert.level === 'critical') ? 'critical' : 'warning';
    bannerText.textContent = list
      .map((alert) => `${RESOURCE_NAMES[alert.resource] || ''} ${Math.round(alert.percent)}%`)
      .join('، ');
  }

  async function load() {
    if (loading || adminAccountRestricted()) return;
    loading = true;
    refresh.disabled = true;
    try {
      const res = await adminFetch('/admin/server-health');
      if (!res.ok) throw new Error('server health');
      const data = await res.json();
      show(data);
      showBanner(data.alerts);
    } catch (_) {
      summary.dataset.level = 'unknown';
      summary.textContent = 'تعذّر قياس السيرفر. اضغط «قياس الآن» للمحاولة مرة أخرى.';
    } finally {
      loading = false;
      refresh.disabled = false;
    }
  }

  async function checkBanner() {
    if (adminAccountRestricted() || Date.now() - lastBannerCheck < BANNER_CHECK_MS) return;
    lastBannerCheck = Date.now();
    try {
      const res = await adminFetch('/admin/server-health/alerts');
      if (res.ok) showBanner((await res.json()).alerts);
    } catch (_) {
      // The next check tries again; the banner stays as it was.
    }
  }

  row.addEventListener('toggle', () => { if (row.open) load(); });
  refresh.addEventListener('click', load);
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'settings' && row.open) load();
    checkBanner();
  });
  setInterval(checkBanner, BANNER_CHECK_MS + 1000);
  checkBanner();
}());
