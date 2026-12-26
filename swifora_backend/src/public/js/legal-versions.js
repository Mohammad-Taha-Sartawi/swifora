// المزيد ← الشروط والخصوصية ← النسخ والموافقات (the owner only): every saved
// version of the two texts, asking for a new acceptance of the one in force,
// and who accepted it. The server: routes/adminLegalVersions.js.
// Uses main.js: adminFetch, adminConfirm, escapeHtml, formatDisplayDateTime,
// showPopup, listPageToLoad, listPagePastEnd, listPagerHtml; its list's pages
// come back through loadLegalPeople.
const LEGAL_ROLES = Object.freeze({
  customer: { many: 'الزبائن', open: 'user' },
  provider: { many: 'السائقين', open: 'driver' },
  store: { many: 'المتاجر', open: 'store' },
});
const LEGAL_STATES = Object.freeze({
  waiting: 'لسا ما وافقوا',
  accepted: 'وافقوا',
  old: 'نسخة قديمة أو ما فتح التطبيق',
});
// What the list shows: { key, role, state }, or null before the first ask.
let legalPeople = null;
let legalPeopleAsked = 0;

async function loadLegalPeople(page) {
  if (!legalPeople) return;
  const list = document.getElementById('legalPeopleList');
  const states = document.getElementById('legalPeopleStates');
  const { key, role, state } = legalPeople;
  legalPeopleAsked += 1;
  const mine = legalPeopleAsked;
  try {
    const query = new URLSearchParams({ role, state, page: String(listPageToLoad('legal-people', page)) });
    const response = await adminFetch(`/admin/legal-versions/${key}/people?${query}`);
    const data = await response.json().catch(() => ({}));
    if (mine !== legalPeopleAsked) return;
    if (!response.ok) throw new Error(data.message || '');
    if (listPagePastEnd(data, data.rows)) {
      await loadLegalPeople(data.pages);
      return;
    }
    states.innerHTML = Object.entries(LEGAL_STATES).map(([name, words]) => `<button type="button" class="status-chip${name === state ? ' active' : ''}" data-legal-state="${name}" aria-pressed="${name === state}">${escapeHtml(words)} (${escapeHtml(data.counts[name])})</button>`).join('');
    list.innerHTML = data.rows.length
      ? `<div class="money-due-list">${data.rows.map((row) => legalPersonHtml(row, role)).join('')}</div>${listPagerHtml('legal-people', data)}`
      : '<p class="empty-state">ما في حدا هون.</p>';
  } catch (error) {
    if (mine !== legalPeopleAsked) return;
    list.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّل. افتح الصفحة كمان مرة.')}</p>`;
  }
}

function legalPersonHtml(row, role) {
  const accepted = row.accepted
    ? `<small>وافق على نسخة ${escapeHtml(row.accepted.number)}: ${escapeHtml(formatDisplayDateTime(row.accepted.at))}</small>` : '';
  return `<div class="money-due-row"><div class="money-due-who">
      <strong><button type="button" class="qa-link" data-open-account="${escapeHtml(`${LEGAL_ROLES[role].open}:${row.fileId}`)}" title="افتح الملف">${escapeHtml(row.name || 'بدون اسم')}</button></strong>
      ${row.publicId ? `<small>ID ${escapeHtml(row.publicId)}</small>` : ''}${accepted}
    </div></div>`;
}

(function legalVersions() {
  const box = document.getElementById('legalVersionsList');
  if (!box) return;
  const status = document.getElementById('legalVersionsStatus');
  const people = document.getElementById('legalPeople');
  const peopleRoles = document.getElementById('legalPeopleRoles');
  let texts = [];
  let busy = false;

  function say(text, tone = '') {
    status.textContent = text || '';
    status.dataset.tone = tone;
  }

  /** For each role, the newest version it is asked to accept, or undefined. */
  const askOf = (text, role) => text.versions
    .flatMap((version) => version.asks.map((ask) => ({ ...ask, number: version.number })))
    .find((ask) => ask.role === role);

  function askedHtml(text) {
    return Object.entries(LEGAL_ROLES).map(([role, words]) => {
      const ask = askOf(text, role);
      if (!ask) return '';
      return `<div class="money-due-row"><div class="money-due-who">
          <strong>طلبت موافقة ${escapeHtml(words.many)} على نسخة ${escapeHtml(ask.number)}</strong>
          <small>${escapeHtml(formatDisplayDateTime(ask.at))} · ${ask.told ? 'انبعتلهم إشعار' : 'الإشعار عم ينبعت'}</small>
        </div>
        <div class="demo-kit-actions">
          <button type="button" class="staff-btn" data-legal-people="${escapeHtml(`${text.key}:${role}`)}"><i class="fas fa-users" aria-hidden="true"></i> مين وافق</button>
          <button type="button" class="staff-btn" data-legal-stop="${escapeHtml(`${text.key}:${role}`)}">بطّل اطلبها</button>
        </div></div>`;
    }).join('');
  }

  function askForm(text) {
    const free = Object.entries(LEGAL_ROLES).filter(([role]) => askOf(text, role)?.number !== text.current);
    if (free.length === 0) return '';
    return `<form class="legal-ask" data-legal-ask="${escapeHtml(text.key)}">
        <p class="server-health-note">مين لازم يوافق على نسخة ${escapeHtml(text.current)}؟</p>
        ${free.map(([role, words]) => `<label class="legal-ask-role"><input type="checkbox" name="role" value="${escapeHtml(role)}" checked> ${escapeHtml(words.many)}</label>`).join('')}
        <button type="submit" class="staff-btn staff-btn-primary"><i class="fas fa-file-signature" aria-hidden="true"></i> اطلب موافقة الكل من جديد</button>
      </form>`;
  }

  function versionRow(text, version) {
    const saved = version.savedAt
      ? `${formatDisplayDateTime(version.savedAt)}${version.savedBy ? ` · ${version.savedBy}` : ''}`
      : 'النص اللي إجا مع التطبيق';
    return `<div class="money-due-row"><div class="money-due-who">
        <strong>نسخة ${escapeHtml(version.number)}${version.number === text.current ? ' (اللي بالتطبيق هلأ)' : ''}</strong>
        <small>${escapeHtml(saved)}</small>
      </div>
      <div class="demo-kit-actions"><button type="button" class="staff-btn" data-legal-read="${escapeHtml(`${text.key}:${version.number}`)}"><i class="fas fa-book-open" aria-hidden="true"></i> اقرأها</button></div></div>`;
  }

  function draw() {
    box.innerHTML = texts.map((text) => `<section>
      <h2 class="settings-title">${escapeHtml(text.title)}</h2>
      ${askForm(text)}
      <div class="money-due-list">${askedHtml(text)}${text.versions.map((version) => versionRow(text, version)).join('')}</div>
    </section>`).join('');
    const asked = legalPeople && askOf(texts.find((text) => text.key === legalPeople.key), legalPeople.role);
    if (!asked) {
      legalPeople = null;
      people.hidden = true;
    }
  }

  async function load() {
    try {
      const response = await adminFetch('/admin/legal-versions');
      if (!response.ok) throw new Error('versions');
      ({ texts } = await response.json());
      draw();
      loadLegalPeople();
    } catch (_) {
      say('ما قدرنا نجيب النسخ. تأكد من الإنترنت وافتح الشاشة من جديد.', 'error');
    }
  }

  function showPeople(key, role) {
    const text = texts.find((item) => item.key === key);
    legalPeople = { key, role, state: legalPeople?.state || 'waiting' };
    document.getElementById('legalPeopleTitle').textContent = `مين وافق على ${text.title}`;
    peopleRoles.innerHTML = Object.entries(LEGAL_ROLES).filter(([name]) => askOf(text, name))
      .map(([name, words]) => `<button type="button" class="status-chip${name === role ? ' active' : ''}" data-legal-role="${name}" aria-pressed="${name === role}">${escapeHtml(words.many)}</button>`).join('');
    people.hidden = false;
    loadLegalPeople(1);
  }

  async function send(url, body) {
    if (busy) return;
    busy = true;
    say('لحظة...');
    try {
      const response = await adminFetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      say(data.message || 'ما زبط. جرّب كمان مرة.', response.ok ? 'success' : 'error');
      await load();
    } catch (_) {
      say('ما وصلنا للسيرفر. تأكد من الإنترنت وجرّب كمان مرة.', 'error');
    } finally {
      busy = false;
    }
  }

  async function read(key, number) {
    try {
      const response = await adminFetch(`/admin/legal-versions/${key}/${number}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      document.getElementById('listModalTitle').textContent = `${data.title}: نسخة ${data.number}`;
      document.getElementById('listModalSub').textContent = data.savedAt ? formatDisplayDateTime(data.savedAt) : '';
      document.getElementById('listModalContent').innerHTML = `<div class="legal-version-text" dir="auto">${escapeHtml(data.content) || 'النص فاضي.'}</div>`;
      showPopup(document.getElementById('listModal'));
    } catch (error) {
      say(error.message || 'ما قدرنا نجيب النص. جرّب كمان مرة.', 'error');
    }
  }

  box.addEventListener('submit', async (event) => {
    event.preventDefault();
    const key = event.target.dataset.legalAsk;
    const text = texts.find((item) => item.key === key);
    const roles = [...event.target.querySelectorAll('input[name="role"]:checked')].map((input) => input.value);
    if (roles.length === 0) {
      say('اختر مين بدك تطلب موافقته.', 'error');
      return;
    }
    const names = roles.map((role) => LEGAL_ROLES[role].many).join(' و');
    if (!await adminConfirm([
      `تطلب من ${names} يوافقوا على «${text.title}» نسخة ${text.current}؟`,
      '• بيوصلهم إشعار مرة وحدة.',
      '• اللي ما وافق بيكمّل طلباته، بس ما بياخد أو بيعمل طلب جديد لحد ما يوافق.',
      roles.includes('store') ? '• المتجر اللي ما وافق بيبيّن مسكّر عند الزبائن.' : '',
      '• اللي نسخته قديمة ما بيوقف عليه إشي.',
    ].filter(Boolean).join('\n'))) return;
    await send(`/admin/legal-versions/${key}/ask`, { number: text.current, roles });
  });

  box.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    const { legalRead, legalPeople: who, legalStop } = button?.dataset || {};
    if (legalRead) read(...legalRead.split(':'));
    if (who) {
      showPeople(...who.split(':'));
      people.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (legalStop) {
      const [key, role] = legalStop.split(':');
      if (await adminConfirm(`تبطّل تطلب موافقة ${LEGAL_ROLES[role].many}؟ بيرجعوا يشتغلوا عادي بدون ما يوافقوا.`)) {
        await send(`/admin/legal-versions/${key}/stop-asking`, { role });
      }
    }
  });

  people.addEventListener('click', (event) => {
    const { legalRole, legalState } = event.target.closest('button')?.dataset || {};
    if (legalRole) showPeople(legalPeople.key, legalRole);
    if (legalState) {
      legalPeople.state = legalState;
      loadLegalPeople(1);
    }
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'legal-versions') return;
    say('');
    load();
  });
})();
