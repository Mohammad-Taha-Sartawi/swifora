// «القرى والمدن» in the dashboard: the places of a governorate, adding one,
// fixing a name, and (the owner) stopping or opening new orders in the whole
// governorate or in one place of it. The server: routes/adminPlaces.js.
// Uses main.js: adminFetch, adminConfirm, adminDialog, adminCan, escapeHtml,
// formatDisplayDateTime, normalizeAreaSearch, loadAreasForDropdown.
(function placesPage() {
  const page = document.getElementById('page-places');
  if (!page) return;
  const select = document.getElementById('placesGovernorate');
  const search = document.getElementById('placesSearch');
  const stoppedBox = document.getElementById('placesStopped');
  const whole = document.getElementById('placesWhole');
  const list = document.getElementById('placesList');
  const status = document.getElementById('placesStatus');
  const form = document.getElementById('placeForm');
  const formTitle = document.getElementById('placeFormTitle');
  const nameInput = document.getElementById('placeName');
  const englishInput = document.getElementById('placeEnglish');
  const englishGroup = document.getElementById('placeEnglishGroup');
  const locationGroup = document.getElementById('placeLocationGroup');
  const locationInput = document.getElementById('placeLocation');
  const formError = document.getElementById('placeFormError');
  // Opens on the first of a staff member's governorates.
  const FIRST = adminAccount.governorates[0] || 'القدس';
  // Adding and fixing names: for whoever may, or may ask the owner.
  const mayChange = adminCan('areas.places') || adminCanAskOwner('areas.places');
  const WHOLE = '';
  let data = null; // { governorate, governorates, places, stopped }
  let editing = null; // the place whose name is being fixed; null = a new one
  let busy = false;
  let asked = 0;

  function say(text, tone = '') {
    status.textContent = text || '';
    status.dataset.tone = tone;
  }

  /** The Arabic name of the whole governorate, or of a place, for a sentence. */
  const nameOf = (key) => (key === WHOLE ? `محافظة ${data.governorate}` : `«${data.places.find((place) => place.key === key)?.name || key}»`);

  function stopButton(key, stopped) {
    if (!adminCan('owner')) return '';
    return stopped
      ? `<button type="button" class="staff-btn staff-btn-success" data-place-action="open" data-place="${escapeHtml(key)}"><i class="fas fa-play" aria-hidden="true"></i> افتح</button>`
      : `<button type="button" class="staff-btn staff-btn-danger" data-place-action="stop" data-place="${escapeHtml(key)}"><i class="fas fa-ban" aria-hidden="true"></i> وقّف</button>`;
  }

  const badge = (text) => `<span class="place-stopped">${escapeHtml(text)}</span>`;

  function stoppedHtml() {
    if (!data.stopped.length) return '';
    return `<h3 class="places-heading">الموقوف الآن</h3><div class="money-due-list">${data.stopped.map((stop) => `<div class="money-due-row is-frozen"><div class="money-due-who">
        <strong>${escapeHtml(stop.name)}${stop.area ? ` <small>(${escapeHtml(stop.governorate)})</small>` : ''}</strong>
        <small>من ${escapeHtml(formatDisplayDateTime(stop.since))}</small>
        ${stop.message ? `<small>الرسالة: ${escapeHtml(stop.message)}</small>` : ''}
      </div><div class="demo-kit-actions"><button type="button" class="staff-btn" data-place-show="${escapeHtml(stop.governorate)}">اعرضها</button></div></div>`).join('')}</div>`;
  }

  function wholeHtml() {
    const stopped = data.stopped.some((stop) => stop.governorate === data.governorate && !stop.area);
    return `<div class="money-due-row place-whole${stopped ? ' is-frozen' : ''}"><div class="money-due-who">
        <strong>محافظة ${escapeHtml(data.governorate)} كاملة ${stopped ? badge('موقوفة') : ''}</strong>
        <small>${escapeHtml(String(data.places.filter((place) => place.fixable).length))} قرية ومدينة</small>
      </div><div class="demo-kit-actions">${stopButton(WHOLE, stopped)}</div></div>`;
  }

  function rowHtml(place) {
    const latin = /[A-Za-z]/.test(place.key) ? `<small><bdi>${escapeHtml(place.key)}</bdi></small>` : '';
    return `<div class="money-due-row${place.stopped ? ' is-frozen' : ''}"><div class="money-due-who">
        <strong>${escapeHtml(place.name)} ${place.stopped ? badge('موقوفة') : ''}</strong>${latin}
      </div><div class="demo-kit-actions">
        ${place.fixable && mayChange ? `<button type="button" class="staff-btn" data-place-action="fix" data-place="${escapeHtml(place.key)}"><i class="fas fa-pen" aria-hidden="true"></i> صلّح الاسم</button>` : ''}
        ${stopButton(place.key, place.stopped)}
      </div></div>`;
  }

  function renderList() {
    const query = normalizeAreaSearch(search.value);
    const found = data.places.filter((place) => !query
      || normalizeAreaSearch(place.name).includes(query) || normalizeAreaSearch(place.key).includes(query));
    list.innerHTML = found.length
      ? found.map(rowHtml).join('')
      : `<p class="empty-state">ما لقينا هالاسم بهالمحافظة.${mayChange ? ' إذا ناقص، اضغط «أضف قرية أو مدينة».' : ''}</p>`;
  }

  function render() {
    const stoppedIn = new Set(data.stopped.map((stop) => stop.governorate));
    select.innerHTML = data.governorates.map((row) => `<option value="${escapeHtml(row.governorate)}"${row.governorate === data.governorate ? ' selected' : ''}>${escapeHtml(row.governorate)} (${escapeHtml(String(row.places))})${stoppedIn.has(row.governorate) ? ' - فيها وقف' : ''}</option>`).join('');
    stoppedBox.innerHTML = stoppedHtml();
    whole.innerHTML = wholeHtml();
    renderList();
  }

  async function load(governorate = data?.governorate || FIRST) {
    asked += 1;
    const mine = asked;
    try {
      const response = await adminFetch(`/admin/places?governorate=${encodeURIComponent(governorate)}`);
      const answer = await response.json().catch(() => ({}));
      if (mine !== asked) return;
      if (!response.ok) throw new Error(answer.message || '');
      data = answer;
      render();
    } catch (error) {
      if (mine !== asked) return;
      list.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'تعذّر التحميل. افتح الصفحة مرة أخرى.')}</p>`;
    }
  }

  /** Sends a change; the server's words are shown, and thrown when it refuses. */
  async function send(url, method, body) {
    const response = await adminFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ governorate: data.governorate, ...body }),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok || answer.success !== true) throw new Error(answer.message || 'تعذّر الحفظ. حاول مرة أخرى.');
    return answer.message;
  }

  /** One change at a time; [work] answers the words to show. */
  async function once(work, onError) {
    if (busy || !data) return;
    busy = true;
    say('جاري الحفظ...');
    try {
      say(await work(), 'success');
      await load();
    } catch (error) {
      onError(error.message);
    } finally {
      busy = false;
    }
  }

  function showForm(place) {
    editing = place;
    formTitle.textContent = place ? `تصليح اسم «${place.name}»` : `قرية أو مدينة جديدة في ${data.governorate}`;
    nameInput.value = place ? place.name : '';
    englishInput.value = place && /[A-Za-z]/.test(place.key) ? place.key : '';
    englishGroup.hidden = Boolean(place?.main);
    locationGroup.hidden = Boolean(place);
    locationInput.value = '';
    formError.textContent = '';
    form.hidden = false;
    form.scrollIntoView({ block: 'nearest' });
    nameInput.focus();
  }

  function hideForm() {
    form.hidden = true;
    editing = null;
  }

  document.getElementById('placeAdd').hidden = !mayChange;
  document.getElementById('placeAdd').addEventListener('click', () => {
    if (data) showForm(null);
  });
  document.getElementById('placeFormCancel').addEventListener('click', hideForm);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const place = editing;
    const body = { name: nameInput.value, englishName: englishGroup.hidden ? '' : englishInput.value };
    formError.textContent = '';
    once(async () => {
      const message = place
        ? await send('/admin/places', 'PUT', { ...body, place: place.key, seenName: place.name })
        : await send('/admin/places', 'POST', { ...body, location: locationInput.value });
      hideForm();
      // The lists of places in the dashboard's other forms.
      loadAreasForDropdown();
      return message;
    }, (message) => {
      say('');
      formError.textContent = message;
    });
  });

  async function stop(key) {
    const message = await adminDialog({
      message: `وقف الطلبات الجديدة في ${nameOf(key)}. الطلبات الجارية بتكمل عادي. اكتب رسالة للناس (اختياري)، مثل: الطرق مسكّرة اليوم.`,
      kind: 'prompt',
      multiline: true,
      danger: true,
    });
    if (message === null) return;
    once(() => send('/admin/places/stop', 'PUT', { place: key, message }), (text) => say(text, 'error'))
      .then(() => document.dispatchEvent(new CustomEvent('admin:stops-changed')));
  }

  async function open(key) {
    if (!await adminConfirm(`نفتح الطلبات في ${nameOf(key)}؟`)) return;
    once(() => send('/admin/places/open', 'PUT', { place: key }), (text) => say(text, 'error'))
      .then(() => document.dispatchEvent(new CustomEvent('admin:stops-changed')));
  }

  page.addEventListener('click', (event) => {
    const show = event.target.closest('[data-place-show]');
    if (show) {
      search.value = '';
      hideForm();
      load(show.dataset.placeShow);
      return;
    }
    const button = event.target.closest('[data-place-action]');
    if (!button || busy || !data) return;
    const key = button.dataset.place;
    if (button.dataset.placeAction === 'fix') showForm(data.places.find((place) => place.key === key));
    else if (button.dataset.placeAction === 'stop') stop(key);
    else open(key);
  });
  select.addEventListener('change', () => {
    search.value = '';
    say('');
    hideForm();
    load(select.value);
  });
  search.addEventListener('input', () => {
    if (data) renderList();
  });
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'places') return;
    say('');
    hideForm();
    load();
  });
}());
