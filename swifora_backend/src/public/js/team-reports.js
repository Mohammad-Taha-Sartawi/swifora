// «افتح بلاغ» for a complaint that came by phone or WhatsApp, and who on
// the team has a report (the owner, 2026-12-24; services/teamReports.js,
// services/reportHolders.js). Uses main.js: adminFetch, adminCan,
// adminAccount, adminAlert, adminConfirm, escapeHtml, accountActionButton,
// formatDisplayDateTime, lightAdImage, reloadReports, loadDashboardStats,
// openReplyModal, showPopup; and support-pictures.js.
const REPORT_PICTURES_MAX = 4;
const REPORT_ABOUT = Object.freeze({ driver: 'عن سائق', user: 'عن زبون', store: 'عن متجر' });

const reportEl = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function reportField(text, input) {
  const field = reportEl('label', 'form-group broadcast-field');
  field.append(reportEl('span', '', text), input);
  return field;
}

function reportChoice(options, chosen) {
  const select = reportEl('select');
  for (const [value, name] of options) {
    const option = reportEl('option', '', name);
    option.value = value;
    select.append(option);
  }
  if (chosen) select.value = chosen;
  return select;
}

/**
 * Choosing an account: a search box and what it finds. [typeOf]: the kind of
 * account now. { node, chosen(), clear() }.
 */
function reportPersonPicker(label, typeOf, onChoose = () => {}) {
  let person = null;
  let asked = 0;
  const input = reportEl('input');
  input.type = 'search';
  input.maxLength = 100;
  input.placeholder = 'الاسم أو ID أو الرقم';
  const found = reportEl('div', 'report-people');
  const node = reportEl('div');
  node.append(reportField(label, input), found);

  function choose(value) {
    person = value;
    const row = reportEl('div', 'report-person is-chosen');
    const change = reportEl('button', 'staff-btn', 'غيّره');
    change.type = 'button';
    change.addEventListener('click', () => { clear(); input.focus(); });
    row.append(reportEl('span', '', personText(value)), change);
    found.replaceChildren(row);
    input.value = '';
    onChoose(value);
  }

  function clear() {
    person = null;
    asked += 1;
    found.replaceChildren();
    onChoose(null);
  }

  input.addEventListener('input', async () => {
    const q = input.value.trim();
    asked += 1;
    const mine = asked;
    if (person) { person = null; onChoose(null); }
    if (q.length < 2) { found.replaceChildren(); return; }
    try {
      const res = await adminFetch(`/admin/reports/find/people?${new URLSearchParams({ type: typeOf(), q })}`);
      const data = await res.json();
      if (mine !== asked) return;
      if (!res.ok) throw new Error();
      found.replaceChildren(...data.people.map((row) => {
        const button = reportEl('button', 'report-person', personText(row));
        button.type = 'button';
        button.addEventListener('click', () => choose(row));
        return button;
      }));
      if (!data.people.length) found.replaceChildren(reportEl('p', 'broadcast-edit-note', 'ما لقينا حساب بهالاسم أو الرقم.'));
    } catch (_) {
      if (mine === asked) found.replaceChildren(reportEl('p', 'form-error', 'ما قدرنا نبحث. جرّب كمان مرة.'));
    }
  });
  return { node, chosen: () => person, clear };
}

const REPORT_ROLE_NAMES = Object.freeze({ provider: 'سائق', customer: 'زبون', store: 'متجر' });
const personText = (person) => [person.name || 'بدون اسم', REPORT_ROLE_NAMES[person.role], person.publicId && `ID ${person.publicId}`, person.place].filter(Boolean).join(' · ');

/** The window «افتح بلاغ»; [type]: about whom, as the page it was opened from. */
async function openReportForm(type) {
  let lists;
  try {
    const res = await adminFetch('/admin/reports/find/kinds');
    lists = await res.json();
    if (!res.ok) throw new Error(lists.message);
  } catch (error) {
    adminAlert(error.message || 'ما قدرنا نفتح النموذج. جرّب كمان مرة.');
    return;
  }
  // One key for this form: pressed twice, one report.
  const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
  const about = reportChoice(Object.entries(REPORT_ABOUT), type);
  const whom = reportPersonPicker('اختر الحساب', () => about.value);
  about.addEventListener('change', () => whom.clear());
  const name = reportEl('input');
  name.type = 'text';
  name.maxLength = 60;
  const nameField = reportField('أو اكتب اسمه، إذا ما إله حساب', name);
  const from = reportPersonPicker('مين اشتكى؟', () => '', (person) => {
    nameField.hidden = Boolean(person);
    note.hidden = !person;
  });
  const note = reportEl('p', 'broadcast-edit-note', 'إله حساب: الشكوى بتظهر عنده بالتطبيق مع النص، وبيوصله خبر لما تتغير حالته. الصور بتضل عند الفريق.');
  note.hidden = true;
  const cameBy = reportChoice(Object.entries(lists.cameBy));
  const kind = reportChoice([['', '— اختر —'], ...lists.kinds.map((word) => [word, word])]);
  const order = reportEl('input');
  order.type = 'text';
  order.dir = 'ltr';
  order.maxLength = 25;
  const content = reportEl('textarea');
  content.rows = 5;
  content.maxLength = 2000;
  const files = reportEl('input');
  files.type = 'file';
  files.accept = 'image/jpeg,image/png';
  files.multiple = true;
  const mine = reportEl('input');
  mine.type = 'checkbox';
  const mineLabel = reportEl('label', 'report-mine');
  mineLabel.append(mine, reportEl('span', '', 'خليه معي، أنا بتابعه'));
  const error = reportEl('p', 'form-error');
  error.setAttribute('role', 'alert');
  const send = reportEl('button', 'staff-btn staff-btn-primary', 'سجّل الشكوى');
  send.type = 'submit';
  const form = reportEl('form', 'broadcast-edit-form report-form');
  form.append(
    reportField('عن مين؟', about), whom.node, from.node, nameField, note,
    reportField('كيف وصلت الشكوى؟', cameBy), reportField('شو نوعها؟', kind),
    reportField('رقم الطلب (اختياري)', order), reportField('شو صار؟', content),
    reportField(`صور (اختياري، لحد ${REPORT_PICTURES_MAX})`, files), mineLabel,
    reportEl('p', 'broadcast-edit-note', 'اللي الشكوى عنه ما بيوصله إشي.'), error, send,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    error.textContent = '';
    const problem = !whom.chosen() ? 'اختر الحساب اللي الشكوى عنه.'
      : !from.chosen() && !name.value.trim() ? 'اختر مين اشتكى، أو اكتب اسمه.'
        : !kind.value ? 'اختر نوع الشكوى.'
          : !content.value.trim() ? 'اكتب شو صار.'
            : (files.files?.length || 0) > REPORT_PICTURES_MAX ? `أكثر إشي ${REPORT_PICTURES_MAX} صور.` : '';
    if (problem) { error.textContent = problem; return; }
    send.disabled = true;
    try {
      const body = new FormData();
      const fields = {
        key, type: about.value, aboutId: whom.chosen().id, fromId: from.chosen()?.id || '',
        fromName: from.chosen() ? '' : name.value.trim(), cameBy: cameBy.value, category: kind.value,
        order: order.value.trim(), content: content.value.trim(), mine: mine.checked ? '1' : '',
      };
      Object.entries(fields).forEach(([field, value]) => body.append(field, value));
      for (const file of files.files || []) body.append('images', await lightAdImage(file));
      const res = await adminFetch('/admin/reports', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        error.textContent = data.message || 'ما انسجّلت الشكوى. جرّب كمان مرة.';
        return;
      }
      closeListModal();
      reloadReports(fields.type);
      loadDashboardStats();
      adminAlert(data.message);
    } catch (_) {
      error.textContent = 'ما في اتصال بالسيرفر. جرّب كمان مرة، والشكوى ما بتنسجّل مرتين.';
    } finally {
      send.disabled = false;
    }
  });

  document.getElementById('listModalTitle').textContent = 'سجّل شكوى';
  document.getElementById('listModalSub').textContent = 'لشكوى وصلت بالتلفون أو واتساب.';
  document.getElementById('listModalContent').replaceChildren(form);
  showPopup(document.getElementById('listModal'));
}

// ---- Who has it ----

const isMyReport = (report) => Boolean(report.holderId) && String(report.holderId) === String(adminAccount.id);
const isOpenReport = (report) => ['in-review', 'in-progress'].includes(report.status);

/** The cell of the lists: whose it is. */
function reportHolderCell(report) {
  if (!report.holderName) return '<td>—</td>';
  return `<td>${isMyReport(report) ? '<strong>معك</strong>' : escapeHtml(report.holderName)}</td>`;
}

/** Who has the open report, how the team opened it, and its other pictures. */
function reportTeamHtml(report, type) {
  const parts = [];
  if (report.madeByTeam) {
    const by = { phone: 'مكالمة', whatsapp: 'واتساب', other: 'طريقة ثانية' }[report.cameBy] || '';
    parts.push(`<p>سجّله فريقنا: <strong>${escapeHtml(report.openedByName || '')}</strong>${by ? ` · وصلت الشكوى: ${escapeHtml(by)}` : ''}</p>`);
  }
  const args = [type, String(report.reportId), String(report.holderId || '')];
  const buttons = [];
  if (isOpenReport(report)) {
    if (isMyReport(report)) buttons.push(accountActionButton('handBackMyReport', args, 'رجّعه، ما بدي أتابعه', 'rotate-left'));
    else if (!report.holderId) buttons.push(accountActionButton('takeReport', args, 'أنا بتابعه', 'hand', 'info'));
    else buttons.push(accountActionButton('freeReport', args, 'خليه مش مع حدا', 'rotate-left'));
    buttons.push(accountActionButton('chooseReportHolder', args, report.holderId ? 'سلّمه لموظف ثاني' : 'سلّمه لموظف', 'user-check', 'info'));
  }
  const held = report.holderName
    ? `<p>الشكوى مع: <strong>${isMyReport(report) ? 'معك' : escapeHtml(report.holderName)}</strong> · من ${escapeHtml(formatDisplayDateTime(report.holderSince))}</p>`
    : isOpenReport(report) ? '<p>الشكوى لسا مش مع حدا.</p>' : '';
  if (held || buttons.length) parts.push(`${held}<div class="report-team-actions">${buttons.join('')}</div>`);
  const pictures = (report.moreImageIds || []).map((imageId) => supportPictureHtml({ imageId }, 'report')).join('');
  if (pictures) parts.push(`<div>${pictures}</div>`);
  return parts.length ? `<div class="report-context report-team">${parts.join('')}</div>` : '';
}

/** Sends a change of who has a report, then shows it as it is now. */
async function changeReportHolder(type, reportId, path, method, body) {
  let message = '';
  try {
    const res = await adminFetch(`/admin/reports/${encodeURIComponent(reportId)}/holder${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    message = data.message || (res.ok ? '' : 'ما زبطت. جرّب كمان مرة.');
  } catch (_) {
    message = 'ما في اتصال بالسيرفر. جرّب كمان مرة.';
  }
  if (message) await adminAlert(message);
  reloadReports(type);
  if (document.getElementById('reportDetailModal')?.classList.contains('show')) openReplyModal(type, reportId);
}

const takeThisReport = (type, reportId) => changeReportHolder(type, reportId, '/mine', 'POST', {});
const handThisBack = (type, reportId) => changeReportHolder(type, reportId, '/mine', 'DELETE', {});
const freeThisReport = (type, reportId, seen) => changeReportHolder(type, reportId, '', 'DELETE', { seen });

/** «لمين؟»: the staff who may see reports. */
async function openHolderChoice(type, reportId, seen) {
  let staff;
  try {
    const res = await adminFetch(`/admin/reports/find/staff?report=${encodeURIComponent(reportId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    staff = data.staff.filter((person) => person.id !== seen);
  } catch (error) {
    adminAlert(error.message || 'ما قدرنا نحمّل الموظفين. جرّب كمان مرة.');
    return;
  }
  document.getElementById('listModalTitle').textContent = 'سلّم الشكوى لموظف';
  document.getElementById('listModalSub').textContent = 'بيوصله تنبيه، والشكوى بتظهر عنده تحت «اللي معي».';
  document.getElementById('listModalContent').replaceChildren(...staff.map((person) => {
    const button = reportEl('button', 'report-person', person.isOwner ? `${person.name} (المدير)` : person.name);
    button.type = 'button';
    button.addEventListener('click', () => {
      closeListModal();
      changeReportHolder(type, reportId, '', 'PUT', { to: person.id, seen });
    });
    return button;
  }));
  if (!staff.length) document.getElementById('listModalContent').replaceChildren(reportEl('p', '', 'ما في موظف ثاني مسموحله الشكاوى وشغله على محافظة هالشكوى.'));
  showPopup(document.getElementById('listModal'));
}
