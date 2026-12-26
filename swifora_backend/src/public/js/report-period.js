// The period of a report in the dashboard: «اليوم، هالأسبوع، هالشهر، الشهر
// الماضي، من يوم ليوم», and what comes back for it. A report says how it is
// asked for and drawn with adminReport(); wherever it is shown, an element
// holds reportPeriodHtml(name). «مبيعات المتاجر» (its page and a store's
// file: store-sales.js) and «تقرير سويفورا» (platform-report.js) use it.
// The server works out the days (services/reportRange.js).
// Uses main.js: adminFetch, escapeHtml, formatDisplayDate, accountKpi.

const REPORT_PERIODS = Object.freeze([
  ['today', 'اليوم'],
  ['week', 'هالأسبوع'],
  ['month', 'هالشهر'],
  ['lastMonth', 'الشهر الماضي'],
  ['days', 'من يوم ليوم'],
]);

// name -> { url, html(data) }
const adminReports = new Map();

function adminReport(name, report) {
  adminReports.set(name, report);
}

/** The period buttons of the report [name], and the place of its answer. */
function reportPeriodHtml(name, target = '') {
  const button = ([key, label]) => `<button type="button" class="report-period-btn" data-report-quick="${key}" aria-pressed="false">${label}</button>`;
  const day = (part, label) => `<label>${label} <input type="text" data-report-day="${part}" inputmode="numeric" dir="ltr" autocomplete="off" maxlength="10" placeholder="13/12/2026"></label>`;
  return `
    <div class="report-host" data-report="${escapeHtml(name)}" data-report-target="${escapeHtml(target)}">
      <p class="help-line" data-help-part="money-periods">أي فترة بدك تشوف؟</p>
      <div class="report-period report-period-many" role="group" aria-label="الفترة">${REPORT_PERIODS.map(button).join('')}</div>
      <form class="old-apps-form report-days" hidden>
        ${day('from', 'من يوم')}
        ${day('to', 'لـ يوم')}
        <button type="submit" class="action-btn info"><i class="fas fa-magnifying-glass" aria-hidden="true"></i> اعرض</button>
      </form>
      <p class="settings-message report-message" role="status" aria-live="polite"></p>
      <div class="report-out"></div>
    </div>`;
}

/** «من 01/12/2026 لـ 24/12/2026 (24 يوم)»; one day is only that day. */
function reportDaysText({ fromDay, toDay, days }) {
  if (days === 1) return formatDisplayDate(fromDay);
  const count = days === 2 ? 'يومين' : `${days} ${days <= 10 ? 'أيام' : 'يوم'}`;
  return `من ${formatDisplayDate(fromDay)} لـ ${formatDisplayDate(toDay)} (${count})`;
}

/** A titled table; each cell is already safe HTML. Nothing without rows. */
function reportTable(title, icon, heads, rows, note = '') {
  if (!rows.length) return '';
  return `
    <div class="commissions-table-container report-part">
      <h3><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(title)}</h3>
      ${note ? `<p class="report-sub">${escapeHtml(note)}</p>` : ''}
      <table class="commissions-table">
        <thead><tr>${heads.map((head) => `<th>${escapeHtml(head)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>`;
}

(function reportPeriod() {
  let asked = 0;

  /** "1/12/2026" as "2026-12-01"; null when it is not written so. */
  function isoDay(text) {
    const match = String(text || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : null;
  }

  function say(host, text, tone = '') {
    const note = host.querySelector('.report-message');
    note.textContent = text;
    note.className = `settings-message report-message${tone ? ` ${tone}` : ''}`;
  }

  async function run(host, query) {
    const report = adminReports.get(host.dataset.report);
    if (!report) return;
    asked += 1;
    const mine = String(asked);
    host.dataset.reportAsked = mine;
    host.dataset.reportQuery = JSON.stringify(query);
    say(host, 'جاري التحميل...');
    let html = '';
    let problem = '';
    try {
      const params = new URLSearchParams(query);
      const response = await adminFetch(`${report.url}?${params}${host.dataset.reportTarget ? `&store=${encodeURIComponent(host.dataset.reportTarget)}` : ''}`);
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) html = report.html(data);
      else problem = data.message || 'ما قدرنا نحمّل الأرقام. جرّب كمان مرة.';
    } catch (_) {
      problem = 'ما قدرنا نحمّل الأرقام. تأكد من الإنترنت وجرّب كمان مرة.';
    }
    // Another period was pressed meanwhile: its answer is the one to show.
    if (host.dataset.reportAsked !== mine) return;
    say(host, problem, problem ? 'error' : '');
    host.querySelector('.report-out').innerHTML = html;
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-report-quick]');
    if (!button) return;
    const host = button.closest('.report-host');
    const key = button.dataset.reportQuick;
    host.querySelectorAll('[data-report-quick]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
    const form = host.querySelector('.report-days');
    form.hidden = key !== 'days';
    if (key === 'days') {
      say(host, 'اكتب اليومين واكبس «اعرض». أطول فترة سنة وحدة.');
      form.querySelector('[data-report-day="from"]').focus();
      return;
    }
    run(host, { range: key });
  });

  document.addEventListener('submit', (event) => {
    if (!event.target.matches?.('.report-days')) return;
    event.preventDefault();
    const host = event.target.closest('.report-host');
    const [from, to] = ['from', 'to'].map((part) => isoDay(host.querySelector(`[data-report-day="${part}"]`).value));
    if (!from || !to) {
      say(host, 'اكتب كل يوم هيك: يوم/شهر/سنة، مثل 13/12/2026.', 'error');
      return;
    }
    run(host, { from, to });
  });

  // A page with a report: this month at first, then the period it was left on.
  document.addEventListener('admin:page-open', (event) => {
    const place = document.querySelector(`[data-report-page="${event.detail?.page}"]`);
    if (!place) return;
    if (!place.querySelector('.report-host')) place.innerHTML = reportPeriodHtml(place.dataset.reportPage);
    const host = place.querySelector('.report-host');
    if (host.dataset.reportQuery) run(host, JSON.parse(host.dataset.reportQuery));
    else host.querySelector('[data-report-quick="month"]').click();
  });
}());
