// المزيد ← الأعطال (the owner only): the server's errors, each kind once
// with how many times it happened, and the emails that did not go out with
// «ابعته مرة ثانية». The server: routes/adminProblems.js.
// Uses main.js: adminFetch, escapeHtml, formatDisplayDateTime.
(function problems() {
  const serverList = document.getElementById('problemsServer');
  if (!serverList) return;
  const mailList = document.getElementById('problemsMails');
  const status = document.getElementById('problemsStatus');
  let busy = false;

  function say(text, tone = '') {
    status.textContent = text || '';
    status.dataset.tone = tone;
  }

  function times(count) {
    if (count === 1) return 'مرة وحدة';
    if (count === 2) return 'مرتين';
    return `${count} ${count % 100 >= 3 && count % 100 <= 10 ? 'مرات' : 'مرة'}`;
  }

  const when = (value) => escapeHtml(formatDisplayDateTime(value));

  function rowHtml({ icon, title, lines, button }) {
    return `<div class="money-due-row">
      <span class="money-due-avatar" aria-hidden="true"><i class="fas ${icon}"></i></span>
      <div class="money-due-who"><strong>${title}</strong>${lines.filter(Boolean).map((line) => `<small>${line}</small>`).join('')}</div>
      <div class="demo-kit-actions">${button}</div>
    </div>`;
  }

  function serverRow(row) {
    const technical = [row.route, row.name, row.place, row.detail].filter(Boolean).map(escapeHtml).join(' · ');
    return rowHtml({
      icon: 'fa-triangle-exclamation',
      title: `${escapeHtml(row.what)} (${times(row.count)})`,
      lines: [
        `وين: ${escapeHtml(row.where)}`,
        row.count === 1 ? when(row.lastAt) : `أول مرة: ${when(row.firstAt)} · آخر مرة: ${when(row.lastAt)}`,
        row.cameBack ? 'رجع بعد ما حلّيته.' : '',
        `للمبرمج: <span dir="ltr" class="problem-technical">${technical}</span>`,
      ],
      button: `<button type="button" class="staff-btn" data-problem-solved="${escapeHtml(row.id)}" data-last-at="${escapeHtml(row.lastAt)}"><i class="fas fa-check" aria-hidden="true"></i> حلّيتها</button>`,
    });
  }

  function mailRow(row) {
    return rowHtml({
      icon: 'fa-envelope',
      title: escapeHtml(row.what),
      lines: [
        `لمين: <span dir="ltr">${escapeHtml(row.to)}</span>`,
        `ليش: ${escapeHtml(row.why)}`,
        `${row.count > 1 ? `${times(row.count)} · آخر مرة: ` : ''}${when(row.lastAt)}`,
      ],
      button: `<button type="button" class="staff-btn staff-btn-primary" data-problem-resend="${escapeHtml(row.id)}"><i class="fas fa-paper-plane" aria-hidden="true"></i> ابعته مرة ثانية</button>`,
    });
  }

  async function load() {
    try {
      const response = await adminFetch('/admin/problems');
      if (!response.ok) throw new Error('problems');
      const data = await response.json();
      const hidden = data.hidden ? `<p class="server-health-note">${data.hidden === 1 ? 'في عطل واحد حلّيته' : `في أعطال حلّيتها (${data.hidden})`} وما رجع صار.</p>` : '';
      serverList.innerHTML = (data.problems.map(serverRow).join('') || '<p class="empty-state">ما في أعطال.</p>') + hidden;
      mailList.innerHTML = data.mails.map(mailRow).join('') || '<p class="empty-state">كل الإيميلات وصلت.</p>';
    } catch (_) {
      say('ما قدرنا نجيب الأعطال. تأكد من الإنترنت وافتح الشاشة من جديد.', 'error');
    }
  }

  async function act(button, url, body) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    say('لحظة...');
    try {
      const response = await adminFetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      say(data.message || 'ما زبط. جرّب مرة ثانية.', response.ok ? 'success' : 'error');
      await load();
    } catch (_) {
      say('ما زبط. تأكد من الإنترنت وجرّب مرة ثانية.', 'error');
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  serverList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-problem-solved]');
    if (button) act(button, `/admin/problems/server/${encodeURIComponent(button.dataset.problemSolved)}/solved`, { lastAt: button.dataset.lastAt });
  });
  mailList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-problem-resend]');
    if (button) act(button, `/admin/problems/mails/${encodeURIComponent(button.dataset.problemResend)}/resend`, {});
  });
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'problems') return;
    say('');
    load();
  });
}());
