// One part of the app stopped alone («المتاجر» and «الطلبات الجديدة»), under
// maintenance in its window, one kind of order («وقف نوع طلبات», the owner's
// own window, with the governorates it is stopped in), one feature («ميزات
// التطبيق», the owner's too), and the banner that
// says on every page what is stopped now: a part, a kind, a place («القرى
// والمدن»), or maintenance that waits for its time. The server: routes/adminMaintenance.js,
// services/appPauses.js, services/typeStops.js, services/featureSwitches.js.
// maintenance.js reads the state and hands it over (admin:stops-state); a
// change here or in places.js asks it to read again (admin:stops-changed).
// Uses main.js: adminFetch, adminDialog, formatDisplayDateTime,
// palestineInputValue.
(function appPauses() {
  const banner = document.getElementById('pausesBanner');
  if (!banner) return;
  const bannerText = document.getElementById('pausesBannerText');
  const panels = [...document.querySelectorAll('[data-pause-part]')].map((panel) => ({
    part: panel.dataset.pausePart,
    panel,
    bar: panel.querySelector('.feature-bar'),
    toggle: panel.querySelector('.feature-switch'),
    label: panel.querySelector('.feature-switch-label'),
    status: panel.querySelector('.feature-bar-message'),
    form: panel.querySelector('form'),
    text: panel.querySelector('textarea'),
    startsAt: panel.querySelector('[name="startsAt"]'),
    endsAt: panel.querySelector('[name="endsAt"]'),
    note: panel.querySelector('.settings-message'),
    where: panel.dataset.pauseName ? panel.querySelector('[data-pause-where]') : null,
    state: null,
    saving: false,
  }));

  const until = (state) => (state.endsAt ? ` حتى ${formatDisplayDateTime(state.endsAt)}` : '');

  /** "المتاجر حتى 24/12/2026 10:00 PM" for each thing stopped now. */
  function stoppedNow(data) {
    const parts = Object.values(data.parts || {}).filter((state) => state.active).map((state) => `${state.name}${until(state)}`);
    const places = (data.places || []).map((place) => `${place.area ? `${place.name} (${place.governorate})` : place.name}`);
    return [...parts, ...places];
  }

  function waiting(data) {
    const rows = [{ ...data, name: 'التطبيق كله' }, ...Object.values(data.parts || {})];
    return rows.filter((state) => state.enabled && !state.active)
      .map((state) => `${state.name} من ${formatDisplayDateTime(state.startsAt)}${until(state)}`);
  }

  function showBanner(data) {
    const now = stoppedNow(data);
    const later = waiting(data);
    banner.hidden = now.length + later.length === 0;
    bannerText.textContent = [
      now.length ? `موقوف الآن: ${now.join('، ')}.` : '',
      later.length ? `بيوقف بموعده: ${later.join('، ')}.` : '',
    ].filter(Boolean).join(' ');
    const stopped = Object.entries(data.parts || {}).filter(([, state]) => state.enabled).map(([part]) => part);
    const hasOf = (group) => stopped.some((part) => part.startsWith(group));
    banner.querySelector('[data-goto-page="maintenance"]').hidden = !(stopped.some((part) => !part.includes('/')) || data.enabled);
    for (const [page, group] of [['order-types', 'types/'], ['app-features', 'features/']]) {
      const link = banner.querySelector(`[data-goto-page="${page}"]`);
      if (link) link.hidden = !hasOf(group);
    }
    banner.querySelector('[data-goto-page="places"]').hidden = !(data.places || []).length;
  }

  function setNote(item, text, tone) {
    item.note.textContent = text || '';
    item.note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  // A feature stopped touches no order.
  const runningGoOn = (item) => (item.part.startsWith('features/') ? '' : ' الطلبات الجارية بتكمل عادي.');

  function statusLine(item) {
    const { state } = item;
    if (state.active) return `موقوف الآن${until(state)}، والناس بيشوفوا رسالتك.${runningGoOn(item)}`;
    if (state.enabled) return `شغّال هلأ، وبيوقف لحاله ${formatDisplayDateTime(state.startsAt)}${until(state)}.`;
    return 'شغّال عادي للكل.';
  }

  function showPanel(item) {
    const { state } = item;
    // The switch says whether the thing runs (the owner, 2026-12-26: green =
    // works, red = stopped), not whether a stop is on.
    item.bar.dataset.state = state ? (state.active ? 'stopped' : state.enabled ? 'waiting' : 'on') : 'unknown';
    item.toggle.setAttribute('aria-checked', state && !state.active ? 'true' : 'false');
    item.toggle.disabled = !state || item.saving || item.toggle.classList.contains('perm-locked');
    item.label.textContent = state ? (state.active ? 'موقوف' : state.enabled ? 'شغّال لحد الموعد' : 'شغّال') : '...';
    item.status.textContent = state ? statusLine(item) : 'تعذر معرفة الحالة. حدّث الصفحة.';
  }

  /** The governorates as boxes to tick, once. */
  function drawWhere(item, governorates) {
    if (!item.where || item.where.childElementCount > 0) return;
    item.where.append(...governorates.map((name) => {
      const label = document.createElement('label');
      label.className = 'pick-option';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = name;
      label.append(box, ` ${name}`);
      return label;
    }));
  }

  const whereBoxes = (item) => (item.where ? [...item.where.querySelectorAll('input')] : []);
  const chosenWhere = (item) => whereBoxes(item).filter((box) => box.checked).map((box) => box.value);

  function fillForm(item) {
    whereBoxes(item).forEach((box) => { box.checked = item.state.governorates.includes(box.value); });
    item.text.value = item.state.text;
    item.text.placeholder = item.state.defaultText;
    item.startsAt.value = palestineInputValue(item.state.startsAt);
    item.endsAt.value = palestineInputValue(item.state.endsAt);
  }

  /** [fill]: also the boxes; a check behind the page leaves what is being typed. */
  function apply(data, { fill = true } = {}) {
    showBanner(data);
    for (const item of panels) {
      if (item.saving || !data.parts?.[item.part]) continue;
      const first = !item.state;
      item.state = data.parts[item.part];
      drawWhere(item, data.governorates || []);
      showPanel(item);
      if (fill || first) fillForm(item);
    }
  }

  async function save(item, paused) {
    if (item.saving || !item.state) return;
    const where = chosenWhere(item);
    const name = item.where
      ? `${item.panel.dataset.pauseName} ${where.length ? `بـ: ${where.join('، ')}` : 'بكل البلد'}`
      : item.state.name;
    if (!paused && !item.state.enabled && (item.startsAt.value || item.endsAt.value)) {
      setNote(item, 'الموعد بيشتغل لما تكبس الزر اللي فوق.', 'error');
      return;
    }
    if (paused && !item.state.enabled) {
      const sure = await adminDialog({
        message: `بدك توقف ${name}${item.startsAt.value ? ' بالموعد اللي كتبته' : ''}؟ الناس بيشوفوا رسالتك.${runningGoOn(item)}`,
        kind: 'confirm',
        danger: true,
      });
      if (!sure) return;
    }
    item.saving = true;
    showPanel(item);
    setNote(item, 'جاري الحفظ...');
    try {
      const response = await adminFetch(`/admin/maintenance/${item.part}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paused,
          text: item.text.value.trim(),
          startsAt: item.startsAt.value,
          endsAt: item.endsAt.value,
          ...(item.where ? { governorates: where } : {}),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success !== true) {
        setNote(item, data.message || 'تعذر الحفظ', 'error');
        return;
      }
      item.state = data.parts[item.part];
      fillForm(item);
      setNote(item, data.message || 'تم الحفظ', 'success');
      document.dispatchEvent(new CustomEvent('admin:stops-changed'));
    } catch (_) {
      setNote(item, 'تعذر الحفظ. تحقق من الاتصال وحاول مرة أخرى.', 'error');
    } finally {
      item.saving = false;
      showPanel(item);
    }
  }

  for (const item of panels) {
    item.toggle.addEventListener('click', () => {
      if (!item.toggle.disabled && item.state) save(item, !item.state.enabled);
    });
    item.form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (item.state && !item.toggle.classList.contains('perm-locked')) save(item, item.state.enabled);
    });
  }

  document.addEventListener('admin:stops-state', (event) => apply(event.detail.data, { fill: event.detail.fill }));
}());
