// The arrows of «أقسام المتاجر» (the owner, 2026-12-24): a section moves one
// place up or down on the customers' «تسوّق» page, and it is saved with the
// press. The server (services/storeSectionOrder.js) is told the places seen
// on the screen, and refuses when someone else moved one in between.
// Uses main.js: adminActionCapability, adminAlert, adminFetch, escapeHtml,
// loadStoreSections, storeSectionsCache.
let storeSectionMoving = false;

/** The two arrows and the place of the section at [index], as HTML. */
function storeSectionOrderHtml(section, index, count) {
  const arrow = (way, icon, word, off) => `<button type="button" class="section-arrow" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="moveStoreSection" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(section.id)}" data-admin-arg-2="${way}" title="${word}" aria-label="${word}: ${escapeHtml(section.name)}"${off ? ' disabled' : ''}><i class="fas ${icon}" aria-hidden="true"></i></button>`;
  return `<span class="section-order"><strong>${index + 1}</strong>${arrow('up', 'fa-arrow-up', 'لفوق', index === 0)}${arrow('down', 'fa-arrow-down', 'لتحت', index === count - 1)}</span>`;
}

/**
 * The list is drawn again after each move: keeps the keyboard on the same
 * section's arrow (on its other one, when the section reached an end).
 * Called before drawing; what it returns is called after.
 */
function keepStoreSectionArrow() {
  const pressed = document.activeElement?.closest?.('.section-arrow');
  if (!pressed) return () => {};
  const [id, way] = ['data-admin-arg-1', 'data-admin-arg-2'].map((name) => pressed.getAttribute(name));
  return () => {
    const arrows = [...document.querySelectorAll('#storeSectionsList .section-arrow')]
      .filter((button) => button.getAttribute('data-admin-arg-1') === id && !button.disabled);
    (arrows.find((button) => button.getAttribute('data-admin-arg-2') === way) || arrows[0])?.focus();
  };
}

async function saveStoreSectionMove(id, way) {
  const index = storeSectionsCache.findIndex((section) => section.id === String(id));
  const target = way === 'up' ? index - 1 : index + 1;
  if (storeSectionMoving || index < 0 || !storeSectionsCache[target]) return;
  storeSectionMoving = true;
  const status = document.getElementById('storeSectionOrderStatus');
  if (status) status.textContent = 'جاري الحفظ...';
  try {
    const res = await adminFetch(`/admin/stores/sections/${encodeURIComponent(id)}/order`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rankNow: index + 1, rankNew: target + 1, rankPast: storeSectionsCache[target].name }),
    });
    const data = await res.json().catch(() => ({}));
    // Saved: said beside the list, without a window to close after each press.
    if (status) status.textContent = data.success ? data.message : '';
    if (!data.success) adminAlert(data.message || 'ما قدرنا نغيّر الترتيب. حاول مرة ثانية.');
  } catch (_) {
    if (status) status.textContent = '';
    adminAlert('ما قدرنا نغيّر الترتيب. حاول مرة ثانية.');
  }
  // The next press counts from the new list: with the old places the server
  // would say that someone else changed the order.
  try {
    await loadStoreSections();
  } finally {
    storeSectionMoving = false;
  }
}
