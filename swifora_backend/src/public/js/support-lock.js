// Who is answering a support conversation (the owner, 2026-12-23): the first
// employee who replies holds it; the others see it live, and instead of the
// reply box they see «الموظف … يباشر مع المستخدم». Its holder hands it over
// («سلّم المحادثة»), the owner takes it («استلمها أنت») or opens it for
// everybody, «تم الحل» frees it, and so does an hour without an answer to the
// customer. The rule itself is on the server (services/supportLock.js); this
// draws it, in «محادثات الدعم» and in the tab «الدعم» of an account's file:
//   .chat-lock[data-lock-of=<conversation>]    the line and its buttons
//   [data-lock-box=<conversation>]             what only the writer sees
// Uses main.js: adminFetch, adminAccount, adminAlert, adminConfirm,
// formatDisplayDateTime, renderConversations.

const supportLocks = new Map();

/** The conversation's lock as it is now; null when anybody may answer. */
function supportLockOf(userId, now = Date.now()) {
  const lock = supportLocks.get(String(userId)) || null;
  return lock?.freesAt && new Date(lock.freesAt).getTime() <= now ? null : lock;
}

function supportLockIsMine(lock) {
  return Boolean(lock && adminAccount.id && String(lock.adminId) === adminAccount.id);
}

/** Whether this account may write in the conversation now. */
function supportMayWrite(userId) {
  const lock = supportLockOf(userId);
  return !lock || adminAccount.isOwner || supportLockIsMine(lock);
}

/** The locks as the list of conversations brought them. */
function rememberSupportLocks(list) {
  supportLocks.clear();
  (list || []).forEach((conversation) => {
    if (conversation.lock) supportLocks.set(String(conversation.userId), conversation.lock);
  });
  drawSupportLocks();
}

function setSupportLock(userId, lock) {
  if (lock) supportLocks.set(String(userId), lock);
  else supportLocks.delete(String(userId));
  drawSupportLocks();
}

/** What the line above the reply box says, and its buttons. */
function supportLockLine(userId) {
  const lock = supportLockOf(userId);
  if (!lock) return { text: '', note: '', buttons: [] };
  const frees = lock.freesAt ? `إذا ضل الزبون بدون رد، بترجع مفتوحة للكل ${formatDisplayDateTime(lock.freesAt)}.` : '';
  if (supportLockIsMine(lock)) {
    return {
      text: 'المحادثة معك: الباقي بيشوفوها وما بيقدروا يكتبوا.',
      note: frees,
      buttons: [{ act: 'release', label: 'سلّم المحادثة', icon: 'fa-people-arrows' }],
    };
  }
  if (adminAccount.isOwner) {
    return {
      text: lock.text,
      note: ['بتقدر تكتب وهي تضل معه.', frees].filter(Boolean).join(' '),
      buttons: [
        { act: 'take', label: 'استلمها أنت', icon: 'fa-hand' },
        { act: 'release', label: 'افتحها للكل', icon: 'fa-lock-open' },
      ],
    };
  }
  return { text: lock.text, note: ['بتقدر ترد بعد ما تخلص معه.', frees].filter(Boolean).join(' '), buttons: [] };
}

function drawSupportLockBar(bar) {
  const userId = bar.dataset.lockOf;
  const line = supportLockLine(userId);
  // Drawn again only when it changed: a button in use keeps its focus.
  const state = JSON.stringify(line);
  if (bar.dataset.lockState === state) return;
  bar.dataset.lockState = state;
  bar.replaceChildren();
  bar.hidden = !line.text;
  if (!line.text) return;
  const text = document.createElement('p');
  text.className = 'chat-lock-text';
  const icon = document.createElement('i');
  icon.className = 'fas fa-user-lock';
  icon.setAttribute('aria-hidden', 'true');
  const words = document.createElement('strong');
  words.textContent = line.text;
  text.append(icon, words);
  bar.append(text);
  line.buttons.forEach(({ act, label, icon: name }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chat-lock-button';
    button.dataset.lockAct = act;
    const mark = document.createElement('i');
    mark.className = `fas ${name}`;
    mark.setAttribute('aria-hidden', 'true');
    const labelText = document.createElement('span');
    labelText.textContent = label;
    button.append(mark, labelText);
    button.addEventListener('click', () => changeSupportLock(userId, act, bar));
    bar.append(button);
  });
  if (line.note) {
    const note = document.createElement('small');
    note.className = 'chat-lock-note';
    note.textContent = line.note;
    bar.append(note);
  }
}

/** Every lock line on the page, and the boxes only the writer sees. */
function drawSupportLocks() {
  document.querySelectorAll('.chat-lock').forEach(drawSupportLockBar);
  document.querySelectorAll('[data-lock-box]').forEach((box) => {
    box.hidden = !supportMayWrite(box.dataset.lockBox);
  });
}

async function changeSupportLock(userId, act, bar = null) {
  if (act === 'take' && !await adminConfirm(`${supportLockOf(userId)?.text || 'موظف ثاني يباشر مع المستخدم'}. بدك تستلمها أنت؟ ما بيقدر يكتب فيها لحد ما تسلّمها أو تكبس «تم الحل».`)) return;
  bar?.querySelectorAll('button').forEach((button) => { button.disabled = true; });
  try {
    const res = await adminFetch(`/api/chat/admin/lock/${encodeURIComponent(userId)}/${act}`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if ('lock' in data) setSupportLock(userId, data.lock);
    if (!res.ok || !data.success) adminAlert(data.message || 'ما زبطت. جرّب كمان مرة.');
    renderConversations();
  } catch (_) {
    adminAlert('ما في اتصال بالسيرفر. جرّب كمان مرة.');
  } finally {
    bar?.querySelectorAll('button').forEach((button) => { button.disabled = false; });
  }
}

/** The lock of one conversation, asked for alone (an account's file). */
async function loadSupportLock(userId) {
  try {
    const res = await adminFetch(`/api/chat/admin/lock/${encodeURIComponent(userId)}`);
    const data = await res.json();
    if (res.ok && data.success) setSupportLock(userId, data.lock);
  } catch (_) { /* the server still refuses a reply that is not allowed */ }
}

/** A reply the server refused: what to say, and the lock it told about. */
function supportReplyRefused(userId, status, data) {
  if (status === 409 && data?.code === 'CHAT_LOCKED') {
    if ('lock' in data) setSupportLock(userId, data.lock);
    return `ما انبعت ردّك: ${data.lock?.text || 'موظف ثاني يباشر مع المستخدم'}.`;
  }
  if (typeof supportPictureRefusal === 'function' && supportPictureRefusal(data)) {
    return `ما انبعت ردّك. ${supportPictureRefusal(data)}`;
  }
  return `ما انبعت ردّك. ${status === 403 && data?.message ? data.message : 'صار خطأ بالسيرفر، جرّب كمان مرة.'}`;
}

/** Somebody took, handed over or freed a conversation. */
function onSupportLock(data) {
  if (!data?.userId) return;
  setSupportLock(data.userId, data.lock || null);
  if (document.getElementById('page-support-chat')?.classList.contains('active-page')) renderConversations();
}

// An hour without an answer passes while the page is open.
let supportLocksHeld = 0;
setInterval(() => {
  if (document.hidden || !supportLocks.size) return;
  drawSupportLocks();
  const held = [...supportLocks.keys()].filter((userId) => supportLockOf(userId)).length;
  if (held !== supportLocksHeld) renderConversations();
  supportLocksHeld = held;
}, 30000);
