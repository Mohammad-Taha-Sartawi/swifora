// Every popup of the dashboard (the owner, 2026-12-18: «لمن بدي اطلع من
// الشاشة المنبثقة اذا ضغطت برا حواف الشاشة المنبثقة عادي اطلع منها مش شرط
// انزل لتحت ... بدون استثناء»):
//  - closes by a click outside it (on the dark area), by Esc, or by the ×
//    fixed at its top, through its own close button (so its page does what it
//    always does on closing);
//  - one with something typed and not saved asks first; one shown once (a new
//    password) asks too (data-quick-confirm);
//  - one without a visible close button (the forced 2FA step) stays;
//  - popups opened on top of each other stack: the newest is on top, and Esc
//    closes that one only.
(function popupClose() {
  // As in style.css (.side-panel).
  const SIDE_PANEL_LAYER = 1160;
  let topLayer = 1100;
  const overlays = () => [...document.querySelectorAll('.modal-overlay.show')];
  const topmost = () => overlays().sort((a, b) => (Number(b.style.zIndex) || 0) - (Number(a.style.zIndex) || 0))[0] || null;
  const visible = (element) => Boolean(element && element.offsetParent !== null && !element.hidden);

  /** The popup's own close button, the one its page uses (not "send"). */
  function closeButtonOf(overlay) {
    const buttons = [...overlay.querySelectorAll('.modal-close-btn, [data-quick-close-btn], [data-staff-action="close-editor"], [data-staff-action="close-password"]')]
      // A button with no type is still a close button here; a declared
      // "submit" sends a form (the 2FA step).
      .filter((button) => button.getAttribute('type') !== 'submit' && !button.classList.contains('two-factor-copy'));
    return buttons.find(visible) || null;
  }

  async function closeOverlay(overlay) {
    if (!overlay || !overlay.classList.contains('show')) return;
    const button = closeButtonOf(overlay);
    if (!button) return;
    // Something typed and not saved, or shown once only (a new password).
    const question = overlay.dataset.dirty === '1'
      ? 'في تعديلات ما انحفظت. بدك تسكّر بدون حفظ؟'
      : (overlay.dataset.quickConfirm || '');
    if (question) {
      const ok = typeof adminConfirm === 'function' ? await adminConfirm(question) : true;
      if (!ok) return;
    }
    overlay.dataset.dirty = '';
    button.click();
  }

  function addTopClose(overlay) {
    const box = overlay.querySelector(':scope > .modal-box');
    if (!box || box.querySelector(':scope > .modal-x')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'modal-x';
    button.setAttribute('aria-label', 'إغلاق');
    button.title = 'إغلاق (أو اضغط برّا الشاشة)';
    button.innerHTML = '<i class="fas fa-xmark" aria-hidden="true"></i>';
    button.addEventListener('click', () => closeOverlay(overlay));
    box.prepend(button);
  }

  function opened(overlay) {
    // Under the sign-in and idle warnings (2000) however many are opened.
    if (topLayer > 1900) {
      topLayer = 1100;
      overlays().filter((item) => item !== overlay)
        .sort((a, b) => (Number(a.style.zIndex) || 0) - (Number(b.style.zIndex) || 0))
        .forEach((item) => { topLayer += 1; item.style.zIndex = String(topLayer); });
    }
    // Opened from a side panel («إضافة متجر»): over it, not behind.
    if (document.body.classList.contains('side-panel-open')) topLayer = Math.max(topLayer, SIDE_PANEL_LAYER);
    topLayer += 1;
    overlay.style.zIndex = String(topLayer);
    overlay.dataset.dirty = '';
    addTopClose(overlay);
    const x = overlay.querySelector(':scope > .modal-box > .modal-x');
    // Shown only when the popup may be closed (a forced step keeps it).
    if (x) requestAnimationFrame(() => { x.hidden = !closeButtonOf(overlay); });
  }

  function watch(overlay) {
    if (overlay.dataset.closeWatched) return;
    overlay.dataset.closeWatched = '1';
    addTopClose(overlay);
    let was = overlay.classList.contains('show');
    if (was) opened(overlay);
    new MutationObserver(() => {
      const now = overlay.classList.contains('show');
      if (now && !was) opened(overlay);
      was = now;
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    // A change typed in a form inside: closing asks first.
    overlay.addEventListener('input', (event) => {
      // A form that only filters a list (data-no-save) has nothing to lose.
      if (event.target.closest('form:not([data-no-save]), .driver-edit-modal')) overlay.dataset.dirty = '1';
    });
    overlay.addEventListener('submit', () => { overlay.dataset.dirty = ''; }, true);
  }

  // A click that starts and ends on the dark area around the popup closes it
  // (selecting text inside and letting go outside does not).
  let pressedOn = null;
  document.addEventListener('pointerdown', (event) => { pressedOn = event.target; }, true);
  document.addEventListener('click', (event) => {
    const overlay = event.target;
    if (!(overlay instanceof Element) || !overlay.classList.contains('modal-overlay')) return;
    if (!overlay.classList.contains('show') || pressedOn !== overlay) return;
    closeOverlay(overlay);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (document.querySelector('.admin-dialog-overlay')) return; // its own Esc
    const overlay = topmost();
    if (overlay) { event.preventDefault(); closeOverlay(overlay); }
  });

  // A popup already open that shows something new comes to the top again;
  // closing from code goes the same way as a click outside.
  window.popupToTop = opened;
  window.popupClose = closeOverlay;

  // Every popup in the page, and any added to it later.
  function start() {
    document.querySelectorAll('.modal-overlay').forEach(watch);
    new MutationObserver((changes) => {
      changes.forEach((change) => change.addedNodes.forEach((node) => {
        if (node instanceof Element && node.classList.contains('modal-overlay')) watch(node);
      }));
    }).observe(document.body, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}());
