// «منع من طلب سائق مباشرة» in a store's file (the owner, 2026-12-24): one
// store cannot order a driver for itself until the team allows it. The
// server: services/storeDirectOrders.js.
// Uses main.js: accountActionButton, adminConfirm, escapeHtml,
// formatDisplayDateTime, storeRequest; order-window.js: openActionPopup.

/** «ممنوع: السبب، من أيمتى، ومين منعه», as safe HTML; or that it may. */
function storeDirectOrdersText(block) {
  if (!block) return 'مسموح';
  return `<strong>ممنوع</strong> · السبب: ${escapeHtml(block.reason || '—')} <small>من ${escapeHtml(formatDisplayDateTime(block.at))}${block.by ? ` · منعه ${escapeHtml(block.by)}` : ''}</small>`;
}

function storeDirectOrdersButton(id, store) {
  return store.directOrdersBlock
    ? accountActionButton('allowStoreDirectOrders', [id, store.name], 'اسمحله يطلب سائق مباشرة', 'truck', 'success')
    : accountActionButton('blockStoreDirectOrders', [id, store.name], 'امنعه من طلب سائق مباشرة', 'ban');
}

function openStoreDirectOrdersBlock(id, name) {
  const popup = openActionPopup('امنعه من طلب سائق مباشرة', `
    <p class="order-window-note">متجر <strong>${escapeHtml(name)}</strong> ما رح يقدر يطلب سائق لحاله من التطبيق لحد ما تسمحله. طلبات زبائنه وتوصيلها بتضل عادي، والطلبات اللي طلبها من قبل بتكمّل.</p>
    <form class="order-action-form" novalidate>
      <label>السبب (بيوصل للمتجر)<textarea name="reason" rows="3" maxlength="300" required></textarea></label>
      <button type="submit" class="action-btn danger"><i class="fas fa-ban" aria-hidden="true"></i> امنعه</button>
    </form>`);
  const form = popup.content.querySelector('form');
  const reasons = readyReasonButtons('direct-orders', form.elements.reason);
  if (reasons) form.prepend(reasons);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    const done = await storeRequest(id, '/direct-orders-block', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: form.elements.reason.value.trim() }),
    });
    button.disabled = false;
    if (done) popup.close();
  });
}

async function allowStoreDirectOrdersAgain(id, name) {
  if (!await adminConfirm(`نسمح لمتجر ${name} يطلب سائق مباشرة من جديد؟ بيوصله خبر.`)) return;
  storeRequest(id, '/direct-orders-block', { method: 'DELETE' });
}
