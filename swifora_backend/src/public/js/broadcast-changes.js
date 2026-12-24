// «عدّل النص» and «اسحب الرسالة» on a group message that was sent (the
// owner, 2026-12-24). Both change what is inside the app for everyone who
// got it; the notice already on a phone's screen cannot be changed or pulled,
// and both say so first. The server: services/broadcastDelivery.js.
// Uses main.js: adminFetch, adminCan, adminConfirm, adminAlert, escapeHtml,
// formatDisplayDateTime, adminActionCapability, loadBroadcastArchive; and
// broadcast-form.js: broadcastExtrasBox, broadcastRequest.
const sentBroadcasts = new Map(); // id -> { target, title, body, image, link, buttonLabel, version }
let broadcastChanging = false;
// The picture and button in the open window (each group has its own screens).
let broadcastEditExtras = null;

/** The line under a sent message: its state, and its two buttons. */
function broadcastChangesHtml(target, message) {
  const by = (name) => (name ? ` · ${name}` : '');
  if (message.withdrawnAt) {
    return `<p class="archive-state withdrawn"><strong>انسحبت</strong> ${escapeHtml(formatDisplayDateTime(message.withdrawnAt))}${escapeHtml(by(message.withdrawnByName))}</p>`;
  }
  const edited = message.editedAt
    ? `<p class="archive-state"><strong>تعدّلت</strong> ${escapeHtml(formatDisplayDateTime(message.editedAt))}${escapeHtml(by(message.editedByName))}</p>`
    : '';
  // Shown to whoever may send to this group; other staff can ask the owner
  // from the same button, as everywhere in the dashboard.
  if (!message.canChange) return edited;
  sentBroadcasts.set(message._id, {
    target, title: message.title, body: message.body, image: message.image, link: message.link, buttonLabel: message.buttonLabel, version: message.version,
  });
  const button = (action, tone, icon, text) => `<button type="button" class="staff-btn${tone}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${action}" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(target)}" data-admin-arg-2="${escapeHtml(message._id)}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${text}</button>`;
  return `${edited}<div class="archive-actions">${button('editBroadcast', '', 'pen', 'عدّل النص')}${button('withdrawBroadcast', ' staff-btn-danger', 'rotate-left', 'اسحب الرسالة')}</div>`;
}

/** Sends one change; true when it was done. [say]: where a refusal is written. */
async function sendBroadcastChange(id, path, method, body, say, file) {
  const { target } = sentBroadcasts.get(id);
  broadcastChanging = true;
  try {
    const request = await broadcastRequest(method, body, file);
    const res = await adminFetch(`/admin/broadcast/${encodeURIComponent(target)}/messages/${encodeURIComponent(id)}${path}`, request);
    const data = await res.json().catch(() => ({}));
    const done = res.ok && data.success === true;
    if (!done) say(data.message || 'ما زبطت. جرّب كمان مرة.');
    // Changed, or not as the screen has it any more.
    if (done || res.status === 409) loadBroadcastArchive(target);
    return done;
  } catch (error) {
    // A picture that does not fit says so itself.
    say(file && /صورة/.test(error?.message) ? error.message : 'ما زبطت. تأكد من الإنترنت وجرّب كمان مرة.');
    return false;
  } finally {
    broadcastChanging = false;
  }
}

async function confirmBroadcastWithdraw(id) {
  const message = sentBroadcasts.get(id);
  if (!message || broadcastChanging) return;
  if (!await adminConfirm([
    `بدك تسحب «${message.title}»؟`,
    '',
    'بتختفي من التطبيق عند كل اللي وصلتهم، وما بترجع.',
    'الإشعار اللي وصل على شاشة الجوال ما بينسحب: بيضل عنده لحد ما يمسحه هو. واللي الرسالة مفتوحة قدامه هلأ بتضل لحد ما يسكّرها.',
  ].join('\n'))) return;
  // Pressed twice: the second question's answer finds the first at work.
  if (broadcastChanging) return;
  if (await sendBroadcastChange(id, '/withdraw', 'POST', {}, adminAlert)) adminAlert('انسحبت الرسالة من التطبيق عند كل اللي وصلتهم.');
}

function broadcastEditPopup() {
  let overlay = document.getElementById('broadcastEditPopup');
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.id = 'broadcastEditPopup';
  overlay.className = 'modal-overlay quick-popup';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'broadcastEditName');
  overlay.innerHTML = `<div class="modal-box">
    <h2 class="quick-list-title" id="broadcastEditName"><i class="fas fa-pen" aria-hidden="true"></i> عدّل نص الرسالة</h2>
    <form class="broadcast-edit-form" id="broadcastEditForm" novalidate>
      <label for="broadcastEditTitle">عنوان الرسالة</label>
      <input type="text" id="broadcastEditTitle" maxlength="150" dir="auto" autocomplete="off">
      <label for="broadcastEditBody">نص الرسالة</label>
      <textarea id="broadcastEditBody" maxlength="2000" rows="6" dir="auto"></textarea>
      <div data-edit-extras></div>
      <p class="broadcast-edit-note">بيتغيّر داخل التطبيق عند كل اللي وصلتهم، بدون إشعار جديد. الإشعار اللي وصل على شاشة الجوال بيضل بالنص القديم.</p>
      <p class="settings-message" id="broadcastEditError" role="alert"></p>
      <div class="staff-modal-actions">
        <button type="submit" class="staff-btn staff-btn-primary"><i class="fas fa-save" aria-hidden="true"></i> احفظ النص</button>
        <button type="button" class="staff-btn" data-quick-close-btn>إغلاق</button>
      </div>
    </form>
  </div>`;
  overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
  overlay.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (broadcastChanging) return;
    const { id, version } = overlay.dataset;
    const error = document.getElementById('broadcastEditError');
    const say = (text) => { error.textContent = text; error.className = 'settings-message error'; };
    const title = document.getElementById('broadcastEditTitle').value.trim();
    const body = document.getElementById('broadcastEditBody').value.trim();
    if (!title || !body) { say('اكتب العنوان والنص.'); return; }
    const extras = broadcastEditExtras.read();
    if (extras.error) { say(extras.error); return; }
    say('');
    if (!await sendBroadcastChange(id, '', 'PUT', { title, body, ...extras.fields, seen: Number(version) }, say, extras.file)) return;
    overlay.classList.remove('show');
    adminAlert('تعدّل النص عند كل اللي وصلتهم.');
  });
  document.body.appendChild(overlay);
  return overlay;
}

function openBroadcastEdit(id) {
  const message = sentBroadcasts.get(id);
  if (!message) return;
  const overlay = broadcastEditPopup();
  overlay.dataset.id = id;
  // The text he sees now: one changed meanwhile is not written over.
  overlay.dataset.version = String(message.version);
  document.getElementById('broadcastEditTitle').value = message.title;
  document.getElementById('broadcastEditBody').value = message.body;
  broadcastEditExtras = broadcastExtrasBox(message.target);
  broadcastEditExtras.set(message);
  overlay.querySelector('[data-edit-extras]').replaceChildren(broadcastEditExtras.node);
  document.getElementById('broadcastEditError').textContent = '';
  overlay.classList.add('show');
  document.getElementById('broadcastEditBody').focus();
}
