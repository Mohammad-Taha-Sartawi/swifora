// The account page (the owner, 2026-12-16, «الشكل 2» of three pictures;
// tidied 2026-12-21, «رتب الملف الشخصي»): a driver's, customer's or store's
// file is one page: one card on top, the key figures under it, and tabs that
// show one group of sections at a time (on a phone, tiles; see below). Everything about the account is inside it:
//  - «الدعم»: its open support conversation, read and answered here (the same
//    conversation as on «محادثات الدعم»);
//  - «رسالة له وحده»: the same message as «رسالة لكل السائقين / الزبائن /
//    المتاجر», to this account only; its app shows it the same way;
//  - the orders, reports, money, insurance, data, management, team notes and
//    devices sections main.js draws, each with its own buttons.
// On a phone (the owner, 2026-12-16, «الشكل 2» للجوال) the index is a grid of
// large tiles; a tile opens its section alone, «كل الأقسام» goes back.
// main.js draws the page (accountPage) and calls accountPageReady.
// Uses main.js: adminFetch, adminCan, adminAlert, escapeHtml,
// formatDisplayDateTime.

const ACCOUNT_BROADCAST_TARGETS = Object.freeze({ driver: 'drivers', user: 'users', store: 'stores' });
const ACCOUNT_DIRECT_TITLE_MAX = 150;
const ACCOUNT_DIRECT_BODY_MAX = 2000;
const ACCOUNT_SUPPORT_MAX = 2000;

// The index's short names, by section.
const ACCOUNT_INDEX_LABELS = Object.freeze({
  summary: 'ملخّص',
  support: 'الدعم',
  orders: 'الطلبات',
  sales: 'المبيعات',
  reports: 'الشكاوى',
  refusals: 'طلبيات ما استلمها',
  money: 'المال',
  insurance: 'التأمين',
  refunds: 'مبالغ رجّعناها',
  direct: 'رسالة له وحده',
  personal: 'البيانات والوثائق',
  store: 'بيانات المتجر',
  hours: 'ساعات الدوام',
  ratings: 'التقييمات',
  driverRatings: 'تقييمات السائقين له',
  'driver-ratings': 'التقييمات',
  'cannot-deliver': '«لا أستطيع التوصيل»',
  'name-request': 'اسم جديد',
  changes: 'أسماء وأرقام قديمة',
  governorate: 'المحافظة والمندوب',
  app: 'تطبيقه وإشعاراته',
  stops: 'منع من إشي واحد',
  badge: 'شروط العلامة الزرقا',
  outside: 'برّا محافظته',
  fake: 'أماكن وهمية',
  owner: 'صاحب المتجر',
  manage: 'إدارة الحساب',
  notes: 'ملاحظات الفريق',
  devices: 'تلفوناته والمنع',
  danger: 'حذف الحساب',
});

// The tabs (the owner, 2026-12-21, «رتب الملف الشخصي»): each shows its
// group of sections, in this order; a section not listed goes to
// «البيانات والحساب». A tab with none of its sections on the file is left out.
const ACCOUNT_TAB_GROUPS = Object.freeze([
  { key: 'orders', label: 'الطلبات', icon: 'list-check', sections: ['orders', 'cannot-deliver', 'sales', 'driverRatings'] },
  { key: 'store', label: 'المتجر', icon: 'store', sections: ['store', 'hours', 'ratings', 'owner'] },
  { key: 'money', label: 'الفلوس والتأمين', icon: 'coins', sections: ['money', 'insurance', 'refunds'] },
  { key: 'contact', label: 'التواصل', icon: 'comments', sections: ['support', 'direct'] },
  { key: 'ratings', label: 'التقييمات', icon: 'star', sections: ['driver-ratings'] },
  { key: 'reports', label: 'الشكاوى', icon: 'flag', sections: ['reports', 'refusals'] },
  { key: 'account', label: 'البيانات والحساب', icon: 'id-card', sections: ['name-request', 'personal', 'governorate', 'app', 'changes', 'manage', 'badge', 'papers', 'outside', 'fake', 'stops', 'devices', 'danger'] },
  { key: 'notes', label: 'ملاحظات الفريق', icon: 'note-sticky', sections: ['notes'] },
]);

function accountTabOf(sectionKey) {
  return (ACCOUNT_TAB_GROUPS.find((group) => group.sections.includes(sectionKey)) || ACCOUNT_TAB_GROUPS.find((group) => group.key === 'account')).key;
}

/** A button that jumps to a section of the page (the header's buttons). */
function accountJumpButton(section, label, icon, extraClass = '') {
  return `<button type="button" class="action-btn${extraClass ? ` ${extraClass}` : ''}" data-acct-jump="${escapeHtml(section)}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(label)}</button>`;
}

// ---- «الدعم» ----
function accountSupportSection(userId) {
  if (!userId || !adminCan('chat.view')) return '';
  return `
    <section class="acct-section acct-support" data-section="support" data-support-user="${escapeHtml(userId)}" aria-label="الدعم">
      <h5 data-help-part="acct-support"><i class="fas fa-headset" aria-hidden="true"></i> الدعم<span class="acct-note">محادثته مع فريق الدعم، نفسها في «محادثات الدعم»</span></h5>
      <div class="acct-support-body"><p class="acct-notes-empty">جاري التحميل...</p></div>
    </section>`;
}

/** Its open conversation in short: what it said last, and how many unread. */
async function loadAccountSupport(card) {
  const section = card.querySelector('.acct-support');
  if (!section) return;
  const body = section.querySelector('.acct-support-body');
  const userId = section.dataset.supportUser;
  try {
    const res = await adminFetch('/api/chat/admin/conversations');
    const list = await res.json();
    if (!res.ok || !Array.isArray(list)) throw new Error('load');
    const conversation = list.find((item) => item.userId === userId);
    const unread = Number(conversation?.unread) || 0;
    setAccountIndexCount(card, 'support', unread);
    if (!conversation) {
      body.innerHTML = `
        <p class="acct-support-none">ما في محادثة دعم مفتوحة معه.</p>
        ${adminCan('chat.send') ? '<div class="acct-actions"><button type="button" class="action-btn chat" data-acct-support-open><i class="fas fa-comments" aria-hidden="true"></i> ابدأ محادثة</button></div>' : ''}`;
      return;
    }
    body.innerHTML = `
      <dl class="acct-fields">
        <dt>آخر رسالة</dt><dd>${escapeHtml(conversation.lastMessage || '')}</dd>
        <dt>متى</dt><dd>${escapeHtml(conversation.lastTime ? formatDisplayDateTime(conversation.lastTime) : '—')}</dd>
        <dt>غير مقروءة</dt><dd>${unread > 0 ? `<span class="acct-chip" data-tone="warn">${escapeHtml(unread)} رسالة جديدة</span>` : 'ولا إشي'}</dd>
      </dl>
      <div class="acct-actions"><button type="button" class="action-btn chat" data-acct-support-open><i class="fas fa-comments" aria-hidden="true"></i> افتح المحادثة</button></div>`;
  } catch (_) {
    body.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل محادثة الدعم.</p>';
  }
}

/** The conversation itself, read here (and marked read), with the reply box. */
async function openAccountSupport(section) {
  const body = section.querySelector('.acct-support-body');
  const userId = section.dataset.supportUser;
  body.innerHTML = '<p class="acct-notes-empty">جاري تحميل المحادثة...</p>';
  try {
    const res = await adminFetch(`/api/chat/admin/messages/${encodeURIComponent(userId)}`);
    const messages = await res.json();
    if (!res.ok || !Array.isArray(messages)) throw new Error('load');
    const canSend = adminCan('chat.send');
    // «باسم مين بترد» for the owner, as above the conversation in «محادثات
    // الدعم» (support-voice.js; the owner, 2026-12-21).
    const voice = canSend && adminAccount?.isOwner === true && typeof window.renderSupportVoiceIn === 'function';
    body.innerHTML = `
      <ol class="acct-thread" aria-label="رسائل المحادثة، الأقدم أولاً">${accountThreadHtml(messages)}</ol>
      <div class="chat-lock acct-lock" data-lock-of="${escapeHtml(userId)}" role="status" hidden></div>
      ${voice ? '<div class="chat-voice acct-voice"></div>' : ''}
      ${canSend ? `
      <form class="acct-support-form" data-lock-box="${escapeHtml(userId)}" novalidate>
        <textarea class="acct-support-input" rows="2" maxlength="${ACCOUNT_SUPPORT_MAX}" aria-label="ردّك عليه" placeholder="اكتب ردّك هنا"></textarea>
        <p class="acct-form-error" role="alert"></p>
        <div class="acct-actions"><button type="submit" class="action-btn chat"><i class="fas fa-paper-plane" aria-hidden="true"></i> إرسال الرد</button>${supportPicturePickerHtml()}</div>
      </form>` : '<p class="acct-notes-empty">الرد على الدعم مش مسموح لحسابك.</p>'}`;
    const thread = body.querySelector('.acct-thread');
    thread.scrollTop = thread.scrollHeight;
    if (voice) window.renderSupportVoiceIn(body.querySelector('.acct-voice'), userId);
    // One employee at a time answers (support-lock.js).
    if (typeof loadSupportLock === 'function') await loadSupportLock(userId);
    const card = section.closest('.acct-card');
    const read = await adminFetch(`/api/chat/admin/messages/${encodeURIComponent(userId)}/read`, { method: 'POST' });
    if (read.ok) {
      setAccountIndexCount(card, 'support', 0);
      if (typeof loadConversations === 'function') loadConversations();
    }
    body.querySelector('.acct-support-input')?.focus();
  } catch (_) {
    body.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل المحادثة.</p>';
  }
}

/** A line that came while the conversation is open here: at its end, once. */
function accountSupportLive(message) {
  document.querySelectorAll('.acct-support').forEach((section) => {
    if (section.dataset.supportUser !== String(message.userId)) return;
    const thread = section.querySelector('.acct-thread');
    if (!thread) return;
    if (message._id && [...thread.children].some((line) => line.dataset.messageId === String(message._id))) return;
    thread.querySelector('.acct-notes-empty')?.remove();
    thread.insertAdjacentHTML('beforeend', accountThreadHtml([message]));
    thread.scrollTop = thread.scrollHeight;
  });
}

/** Who our line went out as: «ريم · موظفة دعم», «المدير · …», or «الدعم». */
function accountSupportWho(signature) {
  if (signature?.name && signature?.title && typeof supportSignatureText === 'function') return supportSignatureText(signature);
  return 'الدعم';
}

function accountThreadHtml(messages) {
  if (!messages.length) return '<li class="acct-notes-empty">ما في رسائل بعد. اكتب أول رسالة له.</li>';
  return messages.map((message) => {
    if (message.kind === 'end') {
      return `<li class="acct-msg-end"${message._id ? ` data-message-id="${escapeHtml(message._id)}"` : ''}><p>${escapeHtml(message.text || '')}</p><time>${escapeHtml(message.createdAt ? formatDisplayDateTime(message.createdAt) : '')}</time></li>`;
    }
    const mine = message.sender === 'admin';
    // With a picture: what was written with it (support-pictures.js).
    const words = message.imageId ? (message.caption || '') : (message.text || '');
    return `<li class="acct-msg${mine ? ' mine' : ''}"${message._id ? ` data-message-id="${escapeHtml(message._id)}"` : ''}>
      <span class="acct-msg-who">${escapeHtml(message.kind === 'auto' ? SUPPORT_AUTO_NAME : mine ? accountSupportWho(message.signature) : 'هو')}</span>
      <p>${escapeHtml(words)}</p>${message.imageId ? supportPictureHtml(message) : ''}
      <time>${words.trim() ? `<span class="copy-mark chat-copy" role="button" tabindex="0" data-copy-value="${escapeHtml(words)}" aria-label="نسخ الرسالة" title="نسخ الرسالة"><i class="fas fa-copy" aria-hidden="true"></i></span> ` : ''}${escapeHtml(message.createdAt ? formatDisplayDateTime(message.createdAt) : '')}</time>
    </li>`;
  }).join('');
}

async function sendAccountSupport(form) {
  const section = form.closest('.acct-support');
  const input = form.querySelector('.acct-support-input');
  const error = form.querySelector('.acct-form-error');
  const button = form.querySelector('button[type="submit"]');
  const text = input.value.trim();
  const picture = pickedSupportPicture(form);
  if (!text && !picture) {
    error.textContent = 'اكتب الرد أولاً.';
    input.focus();
    return;
  }
  button.disabled = true;
  try {
    const res = await adminFetch(
      `/api/chat/admin/reply/${encodeURIComponent(section.dataset.supportUser)}`,
      supportReplyRequest({ text }, picture),
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const why = supportReplyRefused(section.dataset.supportUser, res.status, data);
      error.textContent = why;
      // The box itself is hidden while a colleague answers.
      if (res.status === 409) adminAlert(`${why}\nالنص لسا بالمربع.`);
      return;
    }
    error.textContent = '';
    input.value = '';
    await openAccountSupport(section);
    if (typeof loadConversations === 'function') loadConversations();
  } catch (_) {
    error.textContent = 'ما قدرنا نبعت الرد. جرّب كمان مرة.';
  } finally {
    button.disabled = false;
  }
}

// ---- «رسالة له وحده» ----
function accountDirectSection(kind, userId) {
  const target = ACCOUNT_BROADCAST_TARGETS[kind];
  if (!userId || !target) return '';
  const canSend = adminCan({ drivers: 'broadcast.oneDriver', users: 'broadcast.oneUser', stores: 'broadcast.oneStore' }[target]);
  const canView = adminCan('broadcast.view');
  if (!canSend && !canView) return '';
  const everyone = { drivers: 'لكل السائقين', users: 'لكل الزبائن', stores: 'لكل المتاجر' }[target];
  return `
    <section class="acct-section acct-direct" data-section="direct" data-direct-target="${escapeHtml(target)}" data-direct-user="${escapeHtml(userId)}" aria-label="رسالة له وحده">
      <h5 data-help-part="acct-direct"><i class="fas fa-bullhorn" aria-hidden="true"></i> رسالة له وحده<span class="acct-note">نفس «رسالة ${escapeHtml(everyone)}»، لكنها تصله هو وحده وتظهر عنده بالشكل نفسه</span></h5>
      ${canSend ? `
      <form class="acct-direct-form" novalidate>
        <div class="acct-direct-grid">
          <div class="acct-direct-fields">
            <label>عنوان الرسالة<input type="text" class="acct-direct-title" maxlength="${ACCOUNT_DIRECT_TITLE_MAX}" autocomplete="off" placeholder="مثلاً: تنبيه من سويفورا"></label>
            <label>نص الرسالة<textarea class="acct-direct-body" rows="4" maxlength="${ACCOUNT_DIRECT_BODY_MAX}" placeholder="اكتب الرسالة زي ما بدك تظهر بتطبيقه"></textarea></label>
            <p class="acct-form-error" role="alert"></p>
            <div class="acct-actions"><button type="submit" class="action-btn chat"><i class="fas fa-paper-plane" aria-hidden="true"></i> إرسال له وحده</button></div>
          </div>
          <figure class="acct-direct-preview" aria-label="هكذا تظهر في تطبيقه">
            <figcaption>هكذا تظهر في تطبيقه</figcaption>
            <div class="acct-direct-phone">
              <span class="acct-direct-icon" aria-hidden="true"><i class="fas fa-bullhorn"></i></span>
              <strong class="acct-direct-preview-title">عنوان الرسالة</strong>
              <p class="acct-direct-preview-body">نص الرسالة</p>
              <span class="acct-direct-ok">تم</span>
            </div>
          </figure>
        </div>
      </form>` : ''}
      ${canView ? '<div class="acct-direct-sent"><h6>رسائل سابقة له وحده</h6><ol class="acct-direct-list"><li class="acct-notes-empty">جاري التحميل...</li></ol></div>' : ''}
    </section>`;
}

async function loadAccountDirect(card) {
  const section = card.querySelector('.acct-direct');
  const list = section?.querySelector('.acct-direct-list');
  if (!list) return;
  try {
    const res = await adminFetch(`/admin/broadcast/to/${encodeURIComponent(section.dataset.directUser)}`);
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.messages)) throw new Error('load');
    list.innerHTML = data.messages.length
      ? data.messages.map((message) => `<li><strong>${escapeHtml(message.title)}</strong><p>${escapeHtml(message.body)}</p><time>${escapeHtml(formatDisplayDateTime(message.sentAt))}</time></li>`).join('')
      : '<li class="acct-notes-empty">لسا ما بعتتله رسالة لحاله.</li>';
  } catch (_) {
    list.innerHTML = '<li class="acct-notes-empty">ما قدرنا نحمّل الرسائل السابقة.</li>';
  }
}

function updateAccountDirectPreview(form) {
  const title = form.querySelector('.acct-direct-title').value.trim();
  const body = form.querySelector('.acct-direct-body').value.trim();
  form.querySelector('.acct-direct-preview-title').textContent = title || 'عنوان الرسالة';
  form.querySelector('.acct-direct-preview-body').textContent = body || 'نص الرسالة';
  form.querySelector('.acct-form-error').textContent = '';
}

async function sendAccountDirect(form) {
  const section = form.closest('.acct-direct');
  const titleInput = form.querySelector('.acct-direct-title');
  const bodyInput = form.querySelector('.acct-direct-body');
  const error = form.querySelector('.acct-form-error');
  const button = form.querySelector('button[type="submit"]');
  const title = titleInput.value.trim();
  const body = bodyInput.value.trim();
  if (!title) {
    error.textContent = 'اكتب عنوان الرسالة.';
    titleInput.focus();
    return;
  }
  if (!body) {
    error.textContent = 'اكتب نص الرسالة.';
    bodyInput.focus();
    return;
  }
  button.disabled = true;
  try {
    const res = await adminFetch(`/admin/broadcast/${encodeURIComponent(section.dataset.directTarget)}/to/${encodeURIComponent(section.dataset.directUser)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      error.textContent = data.message || 'ما قدرنا نبعت الرسالة. جرّب كمان مرة.';
      return;
    }
    titleInput.value = '';
    bodyInput.value = '';
    updateAccountDirectPreview(form);
    adminAlert(data.message || 'تم إرسال الرسالة.');
    loadAccountDirect(section.closest('.acct-card'));
  } catch (_) {
    error.textContent = 'ما قدرنا نبعت الرسالة. جرّب كمان مرة.';
  } finally {
    button.disabled = false;
  }
}

// ---- The index at the side ----
function accountSectionLabel(part) {
  const key = part.dataset.section;
  if (ACCOUNT_INDEX_LABELS[key]) return ACCOUNT_INDEX_LABELS[key];
  return part.getAttribute('aria-label') || part.querySelector('h5')?.childNodes[1]?.textContent?.trim() || key;
}

function buildAccountIndex(card) {
  const nav = card.querySelector('.acct-index');
  const body = card.querySelector('.acct-body');
  if (!nav || !body) return;
  const kind = card.dataset.account || 'account';
  const parts = [...body.children].filter((element) => element.dataset.section);
  nav.innerHTML = parts.map((part) => {
    const key = part.dataset.section;
    part.id = `acct-${kind}-${key}`;
    const icon = part.querySelector('h5 i')?.className || (key === 'danger' ? 'fas fa-triangle-exclamation' : 'fas fa-circle');
    const count = Number(part.dataset.indexCount) || 0;
    const classes = [key === 'danger' ? 'danger' : '', count > 0 ? 'has-count' : ''].filter(Boolean).join(' ');
    return `<a href="#${escapeHtml(part.id)}" data-index-for="${escapeHtml(key)}"${classes ? ` class="${classes}"` : ''}>
      <span><i class="${escapeHtml(icon)}" aria-hidden="true"></i> ${escapeHtml(accountSectionLabel(part))}</span>
      <span class="acct-index-count"${count > 0 ? '' : ' hidden'}>${escapeHtml(count)}</span>
    </a>`;
  }).join('');
  nav.querySelector('a')?.setAttribute('aria-current', 'true');

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      const seen = entries.filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (!seen) return;
      nav.querySelectorAll('a').forEach((link) => {
        if (link.dataset.indexFor === seen.target.dataset.section) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      });
    }, { rootMargin: '-100px 0px -60% 0px' });
    parts.forEach((part) => observer.observe(part));
  }
}

function setAccountIndexCount(card, key, count) {
  const part = card?.querySelector(`.acct-body > [data-section="${key}"]`);
  if (part) part.dataset.indexCount = String(Number(count) || 0);
  if (card) updateAccountTabCount(card, accountTabOf(key));
  const link = card?.querySelector(`.acct-index [data-index-for="${key}"]`);
  const badge = link?.querySelector('.acct-index-count');
  if (!badge) return;
  badge.textContent = String(count);
  badge.hidden = !(Number(count) > 0);
  link.classList.toggle('has-count', Number(count) > 0);
}

// ---- The tabs (a computer) ----
// The tab open on a file, kept when the same file is drawn again (after an
// action redraws it).
let accountTabOpen = null;

function buildAccountTabs(card) {
  const bar = card.querySelector('.acct-tabs');
  const body = card.querySelector('.acct-body');
  if (!bar || !body) return;
  const parts = [...body.children].filter((element) => element.dataset.section);
  parts.forEach((part) => { part.dataset.tab = accountTabOf(part.dataset.section); });
  const groups = ACCOUNT_TAB_GROUPS.filter((group) => parts.some((part) => part.dataset.tab === group.key));
  bar.innerHTML = groups.map((group) => `
    <button type="button" role="tab" class="acct-tab" data-tab-for="${escapeHtml(group.key)}" aria-selected="false">
      <i class="fas fa-${escapeHtml(group.icon)}" aria-hidden="true"></i> ${escapeHtml(group.label)}
      <span class="acct-index-count" hidden></span>
    </button>`).join('');
  groups.forEach((group) => updateAccountTabCount(card, group.key));
  const kept = accountTabOpen && accountTabOpen.account === card.dataset.accountId
    && groups.some((group) => group.key === accountTabOpen.tab) ? accountTabOpen.tab : groups[0]?.key;
  if (kept) openAccountTab(card, kept);
}

function openAccountTab(card, tab) {
  card.dataset.tabOpen = tab;
  accountTabOpen = { account: card.dataset.accountId, tab };
  card.querySelectorAll('.acct-tabs [data-tab-for]').forEach((button) => {
    button.setAttribute('aria-selected', String(button.dataset.tabFor === tab));
  });
  card.querySelectorAll('.acct-body > [data-section]').forEach((part) => {
    part.classList.toggle('acct-tab-current', part.dataset.tab === tab);
  });
}

/** The tab's badge: what waits in its sections (unread support, ...). */
function updateAccountTabCount(card, tab) {
  const badge = card.querySelector(`.acct-tabs [data-tab-for="${tab}"] .acct-index-count`);
  if (!badge) return;
  const total = [...card.querySelectorAll(`.acct-body > [data-tab="${tab}"]`)]
    .reduce((sum, part) => sum + (Number(part.dataset.indexCount) || 0), 0);
  badge.textContent = String(total);
  badge.hidden = !(total > 0);
}

// ---- Phones: one section at a time ----
const accountPhoneQuery = window.matchMedia('(max-width: 760px)');
// The section open on a phone, kept when the same page is drawn again
// (after an action redraws it).
let accountPhoneOpen = null;

function openAccountPhoneSection(card, key) {
  const part = card.querySelector(`.acct-body > [data-section="${key}"]`);
  if (!part) return;
  card.querySelectorAll('.acct-body > .acct-phone-current').forEach((other) => other.classList.remove('acct-phone-current'));
  part.classList.add('acct-phone-current');
  card.dataset.phoneOpen = key;
  accountPhoneOpen = { account: card.dataset.accountId, key };
  card.scrollIntoView({ block: 'start' });
  const focusable = part.querySelector('textarea, input, button, [tabindex]');
  if (focusable) focusable.focus({ preventScroll: true });
}

function closeAccountPhoneSection(card) {
  const key = card.dataset.phoneOpen;
  delete card.dataset.phoneOpen;
  card.querySelectorAll('.acct-body > .acct-phone-current').forEach((part) => part.classList.remove('acct-phone-current'));
  accountPhoneOpen = null;
  const tile = card.querySelector(`.acct-index [data-index-for="${key}"]`);
  if (tile) {
    tile.scrollIntoView({ block: 'center' });
    tile.focus({ preventScroll: true });
  }
}

function jumpToAccountSection(card, key) {
  if (accountPhoneQuery.matches) {
    openAccountPhoneSection(card, key);
    return;
  }
  const part = card.querySelector(`.acct-body > [data-section="${key}"]`);
  if (!part) return;
  if (part.dataset.tab) openAccountTab(card, part.dataset.tab);
  part.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const focusable = part.querySelector('textarea, input, button, [tabindex]');
  if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 350);
}

/** Called by main.js once an account page is on screen. */
function accountPageReady(container) {
  const card = container.querySelector('.acct-page');
  if (!card) return;
  buildAccountIndex(card);
  buildAccountTabs(card);
  loadAccountSupport(card);
  loadAccountDirect(card);
  // Drawn again after an action: the same section stays open on a phone.
  if (accountPhoneOpen && accountPhoneOpen.account === card.dataset.accountId) {
    const part = card.querySelector(`.acct-body > [data-section="${accountPhoneOpen.key}"]`);
    if (part) {
      part.classList.add('acct-phone-current');
      card.dataset.phoneOpen = accountPhoneOpen.key;
    }
  } else {
    accountPhoneOpen = null;
  }
}

document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const card = event.target.closest('.acct-page');
  if (!card) return;
  if (event.target.closest('[data-acct-back]')) {
    closeAccountPhoneSection(card);
    return;
  }
  const tab = event.target.closest('.acct-tabs [data-tab-for]');
  if (tab) {
    openAccountTab(card, tab.dataset.tabFor);
    return;
  }
  const jump = event.target.closest('[data-acct-jump]');
  if (jump) {
    jumpToAccountSection(card, jump.dataset.acctJump);
    return;
  }
  const link = event.target.closest('.acct-index a');
  if (link) {
    event.preventDefault();
    jumpToAccountSection(card, link.dataset.indexFor);
    return;
  }
  const open = event.target.closest('[data-acct-support-open]');
  if (open) openAccountSupport(open.closest('.acct-support'));
});

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.matches('.acct-support-form')) {
    event.preventDefault();
    sendAccountSupport(form);
  } else if (form.matches('.acct-direct-form')) {
    event.preventDefault();
    sendAccountDirect(form);
  }
});

document.addEventListener('input', (event) => {
  const form = event.target instanceof Element ? event.target.closest('.acct-direct-form') : null;
  if (form) updateAccountDirectPreview(form);
  if (event.target instanceof Element && event.target.matches('.acct-support-input')) {
    const error = event.target.closest('form')?.querySelector('.acct-form-error');
    if (error) error.textContent = '';
  }
});
