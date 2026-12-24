// Pictures in the support chat and with reports (the server:
// services/supportImages.js): shown under a line, and picked beside a reply
// box, in «محادثات الدعم», in the tab «الدعم» of an account's file and in a
// report's window. A picker is
//   .support-picture > button[data-support-picture=pick], input[type=file],
//                      .support-picture-chosen
// Uses main.js: escapeHtml, adminAlert, lightAdImage.

const SUPPORT_PICTURE_MAX = 3 * 1024 * 1024;
// The picture picked in each picker, until it is sent or taken off.
const pickedSupportPictures = new WeakMap();

/** The picture of a line, to open in full; '' for none. [where]: 'chat' or 'report'. */
function supportPictureHtml(line, where = 'chat') {
  if (!line?.imageId) return '';
  const base = where === 'report' ? '/admin/reports/images/' : '/api/chat/admin/images/';
  const url = `${base}${encodeURIComponent(String(line.imageId))}`;
  return `<a class="support-picture-link" href="${url}" target="_blank" rel="noopener"><img class="order-chat-image" src="${url}" alt="صورة مرفقة، اضغط لفتحها"></a>`;
}


/** The picker beside a reply box. */
function supportPicturePickerHtml() {
  return `<div class="support-picture">
    <button type="button" class="quick-replies-button" data-support-picture="pick" title="ابعت صورة"><i class="fas fa-image" aria-hidden="true"></i><span>صورة</span></button>
    <input type="file" accept="image/jpeg,image/png" aria-label="اختار صورة" hidden>
    <span class="support-picture-chosen" role="status" hidden></span>
  </div>`;
}

const supportPicturePicker = (box) => box?.querySelector?.('.support-picture') || null;

/** The picture picked in [box]'s picker, or null. */
function pickedSupportPicture(box) {
  return pickedSupportPictures.get(supportPicturePicker(box)) || null;
}

/** Puts [file] in the picker (null empties it); [sending]: it is on its way. */
function setSupportPicture(box, file, { sending = false } = {}) {
  const picker = supportPicturePicker(box);
  if (!picker) return;
  if (file && !sending) pickedSupportPictures.set(picker, file);
  else pickedSupportPictures.delete(picker);
  const chosen = picker.querySelector('.support-picture-chosen');
  const pick = picker.querySelector('[data-support-picture="pick"]');
  const input = picker.querySelector('input');
  if (input) input.value = '';
  if (pick) pick.disabled = sending;
  chosen.hidden = !file;
  chosen.innerHTML = '';
  if (!file) return;
  chosen.innerHTML = sending
    ? '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> عم تنبعت الصورة…'
    : `<span class="support-picture-name">${escapeHtml(file.name || 'صورة')}</span> <button type="button" data-support-picture="remove" aria-label="شيل الصورة" title="شيل الصورة"><i class="fas fa-xmark" aria-hidden="true"></i></button>`;
}

/**
 * The request of a reply: JSON for text alone (as always), a form when a
 * picture goes with it.
 */
function supportReplyRequest(fields, picture) {
  if (!picture) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) };
  }
  const form = new FormData();
  Object.entries(fields).forEach(([name, value]) => [].concat(value).forEach((item) => form.append(name, item)));
  form.append('image', picture);
  return { method: 'POST', body: form };
}

/** Why a picture was refused, in the server's words; '' when it was not that. */
function supportPictureRefusal(data) {
  return ['IMAGE_TOO_LARGE', 'IMAGE_INVALID', 'GUEST_NO_PICTURES'].includes(data?.code) ? data.message : '';
}

/** A phone's picture is made lighter first, like the ads' (lightAdImage). */
async function pickSupportPicture(picker, file) {
  if (!file) return;
  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    adminAlert('أرسل صورة بصيغة JPG أو PNG.');
    return;
  }
  const light = await lightAdImage(file);
  if (light.size > SUPPORT_PICTURE_MAX) {
    adminAlert('الصورة كبيرة: الحد 3 ميغابايت.');
    return;
  }
  setSupportPicture(picker.parentElement, light);
}

document.addEventListener('click', (event) => {
  const button = event.target.closest?.('[data-support-picture]');
  if (!button) return;
  const picker = button.closest('.support-picture');
  if (button.dataset.supportPicture === 'pick') picker.querySelector('input').click();
  else setSupportPicture(picker.parentElement, null);
});

document.addEventListener('change', (event) => {
  const picker = event.target.closest?.('.support-picture');
  if (picker) pickSupportPicture(picker, event.target.files?.[0]);
});

// A picture's height is known only once it loads: a conversation read at its
// end stays at its end.
document.addEventListener('load', (event) => {
  const image = event.target;
  const thread = image.closest?.('.support-picture-link') && image.closest('.chat-messages, .acct-thread, .chat-thread');
  if (!thread) return;
  const below = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
  if (below <= image.clientHeight + 80) thread.scrollTop = thread.scrollHeight;
}, true);

// Removed with its account or its year: words instead of a broken picture.
document.addEventListener('error', (event) => {
  const link = event.target.closest?.('.support-picture-link');
  if (!link) return;
  const note = document.createElement('span');
  note.className = 'support-picture-gone';
  note.textContent = 'الصورة مش موجودة (انحذفت أو ما قدرنا نفتحها).';
  link.replaceWith(note);
}, true);
