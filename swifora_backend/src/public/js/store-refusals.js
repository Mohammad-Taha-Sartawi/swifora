// The store orders a customer left at the door (the owner, 2026-12-24): how
// many count in his file, the list with the order of each, and «ابدأ العدّ
// من صفر». The server: services/customerRefusals.js.
// Uses main.js: adminFetch, adminConfirm, adminAlert, adminCan, escapeHtml,
// formatDisplayDateTime, accountSection, accountFields, searchUserById,
// showPopup.

/** The section of a customer's file; none for one who never refused. */
function storeRefusalsSection(user) {
  if (!(Number(user.refusalsTotal) > 0)) return '';
  const id = escapeHtml(user._id);
  const button = (action, label, icon) => `<button type="button" class="action-btn" data-refusals="${action}" data-id="${id}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${label}</button>`;
  return accountSection({
    key: 'refusals',
    icon: 'box-open',
    title: 'طلبيات متاجر ما استلمها',
    fields: accountFields([
      ['محسوبة عليه هلأ', `<strong>${escapeHtml(user.refusalCount)}</strong> <small>بيتجمّد حسابه لما يوصل ${escapeHtml(user.refusalFreezeAt)}</small>`],
      Number(user.refusalsTotal) > Number(user.refusalCount) && ['كلها من الأول', escapeHtml(user.refusalsTotal)],
    ]),
    actions: [
      button('list', 'شوف متى وأي طلب', 'list'),
      Number(user.refusalCount) > 0 && adminCan('users.status') ? button('restart', 'ابدأ العدّ من صفر', 'rotate-left') : '',
    ],
  });
}

(function storeRefusals() {
  async function showList(id) {
    const content = document.getElementById('listModalContent');
    document.getElementById('listModalTitle').textContent = 'طلبيات متاجر ما استلمها';
    document.getElementById('listModalSub').textContent = 'كل طلبية جهّزها متجر والزبون ما أخذها';
    content.innerHTML = '<p class="loading">جاري التحميل...</p>';
    showPopup(document.getElementById('listModal'));
    try {
      const res = await adminFetch(`/admin/users/${encodeURIComponent(id)}/store-refusals`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message);
      const rows = data.refusals.map((refusal) => `<tr>
        <td>${escapeHtml(formatDisplayDateTime(refusal.at))}</td>
        <td>${refusal.orderNumber ? `<bdi dir="ltr">#${escapeHtml(refusal.orderNumber)}</bdi>` : '—'}</td>
        <td>${escapeHtml(refusal.storeName || '—')}</td>
        <td>${escapeHtml(refusal.reason)}</td>
        <td>${refusal.counted ? 'محسوبة' : 'قبل ما انبدأ العدّ من صفر'}</td>
      </tr>`).join('');
      content.innerHTML = `<table class="orders-table"><thead><tr><th>متى</th><th>الطلب</th><th>المتجر</th><th>شو صار</th><th>العدّ</th></tr></thead><tbody>${rows}</tbody></table>`;
    } catch (_) {
      content.innerHTML = '<p class="not-found">ما قدرنا نحمّل القائمة. جرّب كمان مرة.</p>';
    }
  }

  async function restart(id) {
    if (!await adminConfirm('بدك تبدأ العدّ من صفر لهالزبون؟ القائمة بتضل محفوظة، بس من هلأ بينحسب عليه الجديد بس.')) return;
    try {
      const res = await adminFetch(`/admin/users/${encodeURIComponent(id)}/store-refusals/restart`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      await adminAlert(data.message || 'ما قدرنا نبدأ العدّ من صفر. جرّب كمان مرة.');
      searchUserById(id);
    } catch (_) {
      await adminAlert('ما قدرنا نبدأ العدّ من صفر. جرّب كمان مرة.');
    }
  }

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-refusals]') : null;
    if (!button) return;
    if (button.dataset.refusals === 'list') showList(button.dataset.id);
    else restart(button.dataset.id);
  });
}());
