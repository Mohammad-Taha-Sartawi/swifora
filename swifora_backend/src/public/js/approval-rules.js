// «شو بده موافقتك» (the owner only; services/approvalRules.js): every action
// a staff member can do, ticked when it needs the owner's yes each time, and
// the staff he lets do some of them alone.
// Uses main.js: adminFetch, adminAlert, adminConfirm, escapeHtml, showPopup, closeListModal.
(function approvalRules() {
  const box = document.getElementById('approvalRules');
  if (!box) return;
  let page = null;
  let busy = false;

  const actions = () => page.groups.flatMap((group) => group.actions);
  const inputs = () => [...box.querySelectorAll('input[name="approvalKey"]')];
  const isOn = new Map();
  const changed = () => inputs().filter((input) => input.checked !== isOn.get(input.value));

  function row({ key, action, permission, on, locked }) {
    return `
      <label class="staff-check approval-row"${locked ? ' data-locked' : ''}>
        <input type="checkbox" name="${locked ? 'approvalLocked' : 'approvalKey'}" value="${escapeHtml(key)}"${on ? ' checked' : ''}${locked ? ' disabled' : ''}>
        <span>${escapeHtml(action)}<small class="staff-perm-help">${locked
    ? `<i class="fas fa-lock" aria-hidden="true"></i> دايماً بموافقتك: ${escapeHtml(locked)}`
    : `لمين عنده: ${escapeHtml(permission)}`}</small></span>
      </label>`;
  }

  const groupHead = (group) => {
    const on = group.actions.filter((action) => action.on).length;
    return `${escapeHtml(group.label)} <small>${on ? `${on} بموافقتك من ${group.actions.length}` : `${group.actions.length} إجراء، ولا واحد بموافقتك`}</small>`;
  };

  function staffLine(one) {
    const names = one.exempt.map((key) => actions().find((action) => action.key === key)?.action).filter(Boolean);
    return `
      <li class="approval-staff">
        <div><b>${escapeHtml(one.name)}</b><small>${names.length ? `بيعمل بدون ما يسألك: ${names.map(escapeHtml).join('، ')}` : 'مش مستثنى من إشي'}</small></div>
        <button type="button" class="staff-btn" data-approval-staff="${escapeHtml(one.id)}"><i class="fas fa-user-check" aria-hidden="true"></i> استثناء</button>
      </li>`;
  }

  function draw() {
    const open = new Set([...box.querySelectorAll('details[open]')].map((group) => group.dataset.group));
    actions().forEach((action) => isOn.set(action.key, action.on));
    box.innerHTML = `
      <p class="staff-hint">المعلّم: الموظف بيكبس الزر، وبيوصلك طلب، وما بيصير إشي إلا لما توافق. اللي مش معلّم: أي موظف مسموح إله بيعمله لحاله. الطلبات اللي بتستنى هلأ بتضل على القاعدة القديمة.</p>
      ${page.groups.map((group) => `
        <details class="approval-group" data-group="${escapeHtml(group.key)}"${open.has(group.key) ? ' open' : ''}>
          <summary>${groupHead(group)}</summary>
          <div class="staff-alert-kinds">${group.actions.map(row).join('')}</div>
        </details>`).join('')}
      <details class="approval-group" data-group="owner-only"${open.has('owner-only') ? ' open' : ''}>
        <summary data-help-part="approval-owner-only">إلك إنت بس <small>${page.ownerOnly.length} إجراء، ما بينعطوا لموظف</small></summary>
        <ul class="approval-owner">${page.ownerOnly.map((action) => `<li><i class="fas fa-lock" aria-hidden="true"></i> ${escapeHtml(action)}</li>`).join('')}</ul>
      </details>
      <div class="approval-save">
        <button type="button" class="action-btn success" data-approval-save disabled><i class="fas fa-check" aria-hidden="true"></i> <span>احفظ</span></button>
        <button type="button" class="staff-btn" data-approval-reset${page.usual ? ' disabled' : ''}>رجّع للعادي</button>
        <small>${page.usual ? 'هاي القائمة العادية.' : 'القائمة متغيّرة عن العادي.'}</small>
      </div>
      <h3 class="approval-title" data-help-part="approval-trusted">موظف بتثق فيه؟</h3>
      <p class="staff-hint">الموظف المستثنى بيعمل الإجراءات اللي بتختارها لحاله بدون ما يستنى موافقتك. وكل إشي بيضل يتسجّل بالسجل.</p>
      ${page.staff.length ? `<ul class="staff-devices">${page.staff.map(staffLine).join('')}</ul>` : '<p class="staff-muted">ما عندك موظفين.</p>'}`;
  }

  async function send(path, method, body) {
    const response = await adminFetch(`/admin/approval-rules${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.message || 'ما زبطت. جرّب كمان مرة.');
    page = data;
    draw();
    return data;
  }

  /** One press at a time; what went wrong is said. */
  async function once(work) {
    if (busy) return;
    busy = true;
    try {
      const data = await work();
      if (data?.message) adminAlert(data.message);
    } catch (problem) {
      adminAlert(problem.message || 'ما في اتصال. جرّب كمان مرة.');
    } finally {
      busy = false;
    }
  }

  async function load() {
    box.innerHTML = '<p class="loading">جاري التحميل...</p>';
    try {
      await send('', 'GET');
    } catch (problem) {
      box.innerHTML = `<p class="not-found">${escapeHtml(problem.message)}</p>`;
    }
  }

  async function save() {
    const nameOf = (input) => actions().find((action) => action.key === input.value).action;
    const list = (title, some) => (some.length ? `${title}\n${some.map((input) => `- ${nameOf(input)}`).join('\n')}` : '');
    const different = changed();
    const question = [
      list('بيصيروا بموافقتك كل مرة:', different.filter((input) => input.checked)),
      list('بيصيروا بدون موافقتك، وأي موظف مسموح إله بيعملهم لحاله:', different.filter((input) => !input.checked)),
    ].filter(Boolean).join('\n\n');
    if (!await adminConfirm(question)) return null;
    const on = [...box.querySelectorAll('input[type="checkbox"]')].filter((input) => input.checked).map((input) => input.value);
    return send('', 'PUT', { on, version: page.version });
  }

  function openStaff(staff) {
    const may = actions().filter((action) => staff.may.includes(action.key));
    document.getElementById('listModalTitle').textContent = 'شو بيعمل بدون موافقتك؟';
    document.getElementById('listModalSub').textContent = staff.name;
    document.getElementById('listModalContent').innerHTML = may.length ? `
      <form class="freeze-form" id="approvalStaffForm" novalidate>
        <p class="freeze-hint">علّم اللي بتخلّيه يعمله لحاله. هون بس اللي بده موافقتك وهو مسموح إله. العادي: ولا واحد.</p>
        <div class="staff-alert-kinds">${may.map(({ key, action }) => `
          <label class="staff-check"><input type="checkbox" name="approvalExempt" value="${escapeHtml(key)}"${staff.exempt.includes(key) ? ' checked' : ''}> <span>${escapeHtml(action)}</span></label>`).join('')}</div>
        <p class="form-error" id="approvalStaffError" role="alert"></p>
        <div class="freeze-actions"><button type="submit" class="action-btn success"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button></div>
      </form>` : '<p class="not-found">ما في عنده إشي بده موافقتك.</p>';
    showPopup(document.getElementById('listModal'));
    const form = document.getElementById('approvalStaffForm');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      once(async () => {
        const exempt = [...form.querySelectorAll('input[name="approvalExempt"]')].filter((input) => input.checked).map((input) => input.value);
        try {
          const data = await send(`/staff/${encodeURIComponent(staff.id)}`, 'PUT', { exempt, seen: staff.exempt });
          closeListModal();
          return data;
        } catch (problem) {
          document.getElementById('approvalStaffError').textContent = problem.message;
          return null;
        }
      });
    });
  }

  box.addEventListener('change', () => {
    const count = changed().length;
    const button = box.querySelector('[data-approval-save]');
    button.disabled = !count;
    button.querySelector('span').textContent = count ? `احفظ (${count})` : 'احفظ';
  });
  box.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button) return;
    if (button.hasAttribute('data-approval-save')) once(save);
    if (button.hasAttribute('data-approval-reset')) {
      once(async () => (await adminConfirm('ترجيع القائمة للعادي؟ اللي زدته بينشال، واللي شلته بيرجع، وما بيضل موظف مستثنى.')
        ? send('/reset', 'POST', { version: page.version }) : null));
    }
    const id = button.getAttribute('data-approval-staff');
    if (!id) return;
    // Saving there draws the page again: the ticks changed here would go.
    if (changed().length) adminAlert('احفظ اللي غيّرته بالقائمة أول.');
    else openStaff(page.staff.find((one) => one.id === id));
  });
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'staff-approvals') load();
  });
}());
