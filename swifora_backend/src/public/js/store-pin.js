// «ثبّته أول القائمة» (the owner, 2026-12-24): a store stands first in the
// customers' lists until the end of a day the team picks. From the store's
// file; the stores list says who is pinned and until when. The server:
// services/storePin.js.
// Uses main.js: accountChip, adminConfirm, escapeHtml, formatDisplayDate,
// palestineInputValue, storeRequest; order-window.js: openActionPopup.

/** «مثبّت لحد 31/12/2026», for its file and the stores list. */
function storePinnedChip(pin) {
  return accountChip(`مثبّت لحد ${formatDisplayDate(pin.until)}`, 'info', 'thumbtack');
}

/** Until when, and who pinned it, as safe HTML. */
function storePinText(pin) {
  return `لحد آخر يوم ${escapeHtml(formatDisplayDate(pin.until))}${pin.by ? ` · ثبّته ${escapeHtml(pin.by)}` : ''}`;
}

function openStorePin(id, name, until) {
  const today = palestineInputValue(new Date()).slice(0, 10);
  const popup = openActionPopup(until ? 'غيّر يوم التثبيت' : 'ثبّته أول القائمة', `
    <p class="order-window-note">متجر <strong>${escapeHtml(name)}</strong> رح يطلع أول المتاجر عند الزبائن وهو فاتح. ولما يسكّر بيطلع أول المتاجر المسكّرة. بيخلص لحاله بآخر اليوم اللي بتختاره. ما بيوصل للمتجر خبر، وما بينكتب بالتطبيق إنه مثبّت.</p>
    <form class="order-action-form" novalidate>
      <label>لحد أي يوم؟<input name="day" type="date" min="${today}" value="${until ? palestineInputValue(until).slice(0, 10) : today}" required></label>
      <button type="submit" class="action-btn info"><i class="fas fa-thumbtack" aria-hidden="true"></i> ${until ? 'احفظ' : 'ثبّت'}</button>
    </form>`);
  const form = popup.content.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    const done = await storeRequest(id, '/pin', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day: form.elements.day.value }),
    });
    button.disabled = false;
    if (done) popup.close();
  });
}

async function removeStorePin(id, name) {
  if (!await adminConfirm(`نلغي تثبيت متجر ${name}؟ بيرجع لترتيبه العادي عند الزبائن.`)) return;
  storeRequest(id, '/pin', { method: 'DELETE' });
}
