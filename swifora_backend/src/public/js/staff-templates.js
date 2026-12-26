// «قوالب الصلاحيات» in the form of a staff account (the owner only;
// services/permissionTemplates.js): pressing one fills the ticks below it,
// which stay the owner's to change before saving. His own templates are
// saved from the ticks on the screen, renamed, changed and deleted here.
// A template says which governorates too, or leaves them as they are.
// Uses main.js: adminFetch, adminAlert, adminConfirm, adminPrompt, escapeHtml;
// staff-places.js: staffPlaces.
(function staffTemplates() {
  const box = document.getElementById('staffTemplates');
  const groups = document.getElementById('staffPermGroups');
  if (!box || !groups) return;
  const from = document.getElementById('staffPermFrom');
  let templates = [];
  let version = null;
  let busy = false;

  const ticks = () => [...groups.querySelectorAll('input[name="staffPermission"]')];
  const byId = (id) => templates.find((template) => template.id === id);

  function draw() {
    const button = (template) => `<button type="button" class="staff-btn staff-template" data-template-use="${escapeHtml(template.id)}">${escapeHtml(template.name)} <small>${template.permissions.length}</small></button>`;
    const own = templates.filter((template) => !template.ready);
    box.innerHTML = `
      <div class="staff-template-row">${templates.map(button).join('')}</div>
      <details class="staff-template-more">
        <summary data-help-part="staff-own-templates">قوالبي (${own.length})</summary>
        <p class="staff-hint">القالب بيعبّي العلامات بس. إذا غيّرت قالب أو حذفته، الموظفين اللي انعملوا منه بيضلّوا زي ما هم.</p>
        ${own.map((template) => `
          <div class="staff-template-own">
            <b>${escapeHtml(template.name)}${template.governorates ? ` <small>${escapeHtml(staffPlaces.label(template.governorates))}</small>` : ''}</b>
            <button type="button" class="staff-btn" data-template-rename="${escapeHtml(template.id)}">غيّر الاسم</button>
            <button type="button" class="staff-btn" data-template-ticks="${escapeHtml(template.id)}">خلّيه زي المعلّم هلأ</button>
            <button type="button" class="staff-btn staff-btn-danger" data-template-delete="${escapeHtml(template.id)}">احذفه</button>
          </div>`).join('')}
        <label class="staff-check staff-template-places"><input type="checkbox" data-template-places> <span>احفظ معه محافظات الشغل كمان</span></label>
        <button type="button" class="staff-btn" data-template-save><i class="fas fa-plus" aria-hidden="true"></i> احفظ المعلّم هلأ كقالب</button>
      </details>`;
  }

  function use(template) {
    const wanted = new Set(template.permissions);
    const inputs = ticks();
    inputs.forEach((input) => { input.checked = wanted.has(input.value); });
    if (template.governorates) staffPlaces.show(template.governorates);
    // The form counts its ticks again, and knows it was changed.
    inputs[0]?.dispatchEvent(new Event('change', { bubbles: true }));
    from.hidden = false;
    from.textContent = `المسموح منسوخ من قالب «${template.name}». زيد أو شيل اللي بدك قبل ما تحفظ.`;
  }

  async function send(path, method, body) {
    if (busy) return;
    busy = true;
    try {
      const response = await adminFetch(`/admin/staff-templates${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        adminAlert(data.message || 'ما انحفظ القالب. جرّب كمان مرة.');
        return;
      }
      templates = data.templates;
      const open = box.querySelector('details')?.open;
      draw();
      box.querySelector('details').open = open;
      adminAlert(data.message);
    } catch {
      adminAlert('ما في اتصال. جرّب كمان مرة.');
    } finally {
      busy = false;
    }
  }

  /** The ticks, with the governorates when he wants them in it; null after saying what is missing. */
  function chosen() {
    const picked = { permissions: ticks().filter((input) => input.checked).map((input) => input.value), permissionsVersion: version };
    if (!box.querySelector('[data-template-places]')?.checked) return picked;
    const governorates = staffPlaces.read();
    if (governorates) return { ...picked, governorates };
    adminAlert('علّم محافظة وحدة على الأقل، أو اختر «كل المحافظات».');
    return null;
  }
  const path = (template) => `/${encodeURIComponent(template.id)}`;

  const PRESSES = {
    use,
    async rename(template) {
      const name = await adminPrompt(`الاسم الجديد لقالب «${template.name}»:`);
      if (name !== null) send(path(template), 'PUT', { name });
    },
    async ticks(template) {
      const next = chosen();
      if (!next) return;
      const places = next.governorates ? `، لـ${staffPlaces.label(next.governorates)}` : '';
      if (await adminConfirm(`قالب «${template.name}» بيصير فيه ${next.permissions.length} إشي مسموح${places}، زي المعلّم هلأ. الموظفين اللي عندك ما بيتغيّروا.`)) send(path(template), 'PUT', next);
    },
    async delete(template) {
      if (await adminConfirm(`حذف قالب «${template.name}»؟ الموظفين اللي انعملوا منه بيضلّوا زي ما هم.`)) send(path(template), 'DELETE');
    },
  };

  box.addEventListener('click', async (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button) return;
    if (button.hasAttribute('data-template-save')) {
      const picked = chosen();
      if (!picked) return;
      const name = await adminPrompt('شو اسم القالب؟ (مثلاً: دعم المسا)');
      if (name !== null) send('', 'POST', { name, ...picked });
      return;
    }
    const [press, id] = ['use', 'rename', 'ticks', 'delete'].map((key) => [key, button.getAttribute(`data-template-${key}`)]).find(([, value]) => value) || [];
    const template = byId(id);
    if (template) PRESSES[press](template);
  });

  document.addEventListener('admin:staff-loaded', (event) => {
    templates = event.detail.templates || [];
    version = event.detail.permissionsVersion;
    draw();
  });
}());
