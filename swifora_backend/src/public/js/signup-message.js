// The message to a driver or a store after the team accepts or refuses their
// sign-up (the owner, 2026-12-16): ready texts to pick from, the chosen one
// can be edited or written from scratch, and it is sent from the owner's own
// phone — the messages app (sms:) or WhatsApp — or copied. Nothing is sent
// by the server. The contact comes with the answer
// (services/signupContact.js); main.js calls showSignupMessage.
// Uses main.js: adminAlert.

const SIGNUP_MESSAGE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.swifora.app';

/** The ready texts for this contact: [{ label, text }], the last one empty. */
function signupMessageChoices(contact) {
  const name = String(contact?.name || '').trim();
  const hello = name ? `أهلاً ${name}،` : 'أهلاً،';
  const store = contact?.role === 'store';
  const own = { label: 'رسالة من عندي', text: '' };
  // The email confirmation link, when the email has not been confirmed
  // (services/emailVerification.js): it works once, for 24 hours.
  const link = /^https?:\/\/\S+$/.test(String(contact?.confirmLink || '')) ? contact.confirmLink : '';

  if (contact?.outcome === 'confirm') {
    if (!link) return [own];
    return [
      {
        label: 'رابط التأكيد',
        text: `${hello} هذا رابط تأكيد بريدك في سويفورا. اضغطه مرة وحدة (بيشتغل 24 ساعة): ${link} وبعدها ارجع للتطبيق وكمّل.`,
      },
      {
        label: 'قصيرة',
        text: `رابط تأكيد حسابك في سويفورا: ${link}`,
      },
      own,
    ];
  }

  if (contact?.outcome === 'rejected') {
    const reason = String(contact.reason || '').trim().replace(/[.。]+$/, '');
    const what = store ? 'طلب تسجيل متجرك' : 'طلب تسجيلك كسائق';
    return [
      {
        label: 'اعتذار مع السبب',
        text: `${hello} نعتذر، لم تتم الموافقة على ${what} في سويفورا. السبب: ${reason}. تقدر تسجّل من جديد بعد ما تعالج السبب.`,
      },
      {
        label: 'طلب تعديل',
        text: `${hello} ${what} في سويفورا بحاجة لتعديل: ${reason}. عدّله وسجّل من جديد، وإذا عندك سؤال رد على هالرسالة.`,
      },
      {
        label: 'قصيرة',
        text: `${hello} ما تمت الموافقة على ${what} في سويفورا. السبب: ${reason}.`,
      },
      {
        label: 'سجّل من جديد من التطبيق',
        text: `${hello} ${what} في سويفورا ما انقبل لأنه: ${reason}. صلّحها وسجّل من جديد من التطبيق، وإذا مش عندك أو بدّه تحديث نزّله من هون: ${SIGNUP_MESSAGE_PLAY_URL}`,
      },
      {
        label: 'اتصل فينا',
        text: `${hello} بخصوص ${what} في سويفورا: ${reason}. ردّ على هالرسالة أو احكينا لنساعدك تكمّل التسجيل صح.`,
      },
      own,
    ];
  }

  const start = store
    ? 'ادخل للتطبيق بنفس البريد وكلمة المرور، وافتح متجرك لتبدأ تستقبل الطلبات.'
    : 'ادخل للتطبيق بنفس البريد وكلمة المرور، وشغّل «استقبال الطلبات» لتبدأ.';
  const withLink = link ? [{
    label: 'ترحيب مع رابط تأكيد البريد',
    text: `${hello} تمت الموافقة على ${store ? 'متجرك' : 'تسجيلك كسائق'} في سويفورا ✅ ضايل خطوة وحدة: اضغط هالرابط لتأكيد بريدك (بيشتغل مرة وحدة خلال 24 ساعة): ${link} وبعدها ادخل للتطبيق بنفس البريد وكلمة المرور.`,
  }] : [];
  return [
    ...withLink,
    {
      label: 'ترحيب وكيف يبدأ',
      text: `${hello} تمت الموافقة على ${store ? 'متجرك' : 'تسجيلك كسائق'} في سويفورا ✅ ${start}`,
    },
    {
      label: 'مبروك قصيرة',
      text: `${name ? `مبروك ${name}!` : 'مبروك!'} ${store ? 'متجرك صار فعّال' : 'حسابك كسائق صار فعّال'} على سويفورا 🎉 افتح التطبيق وسجّل دخول، وبالتوفيق.`,
    },
    {
      label: 'مع رابط التطبيق',
      text: `${hello} وافقنا على ${store ? 'متجرك' : 'حسابك'} في سويفورا ✅ إذا التطبيق مش عندك أو بدّه تحديث، نزّله من هون: ${SIGNUP_MESSAGE_PLAY_URL}`,
    },
    own,
  ];
}

/** What the box asks for, under the server's message. */
function signupMessageHint(contact) {
  const pick = 'ابعتله رسالة من جوالك: اختار نص جاهز أو عدّله أو اكتب رسالتك.';
  if (contact?.outcome === 'confirm') return `${pick}\nالرابط مكتوب بالنص، لا تحذفه.`;
  if (contact?.outcome === 'approved' && contact?.confirmLink) {
    return 'بريده لسّا مش مؤكَّد. عنده طريقتين:\n'
      + '١) عبر البريد: وصله رابط على بريده لما سجّل.\n'
      + '٢) عبر رسالة: إذا البريد ما وصله، أول نص جاهز فيه رابط تأكيد بديل (مرة وحدة، 24 ساعة).\n\n'
      + pick;
  }
  return pick;
}

/** Links that open the owner's phone with the number and the text ready. */
function signupMessageLinks(contact, text) {
  const number = String(contact?.international || '');
  if (!/^\+97[02]5\d{8}$/.test(number)) return { sms: '', whatsapp: '' };
  const body = encodeURIComponent(String(text || ''));
  return {
    // "?&body=" is read by both Android and iPhone.
    sms: `sms:${number}?&body=${body}`,
    whatsapp: `https://wa.me/${number.slice(1)}?text=${body}`,
  };
}

/** The box shown after an acceptance or a refusal: [done] is the server's message. */
function showSignupMessage(done, contact) {
  const overlay = document.createElement('div');
  overlay.className = 'admin-dialog-overlay';
  const box = document.createElement('div');
  box.className = 'admin-dialog signup-message';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'رسالة لصاحب الطلب');

  const head = document.createElement('p');
  head.className = 'admin-dialog-message';
  head.textContent = `${String(done || '')}\n\n${signupMessageHint(contact)}`;

  const to = document.createElement('p');
  to.className = 'signup-message-to';
  to.textContent = `إلى: ${contact?.name || '—'}`;
  const phone = document.createElement('bdi');
  phone.dir = 'ltr';
  phone.textContent = contact?.phone ? ` (${contact.phone})` : '';
  to.append(phone);

  const choices = document.createElement('div');
  choices.className = 'signup-message-choices';
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'رسائل جاهزة');

  const field = document.createElement('textarea');
  field.className = 'admin-dialog-input';
  field.rows = 5;
  field.maxLength = 600;
  field.setAttribute('aria-label', 'نص الرسالة');

  const note = document.createElement('p');
  note.className = 'signup-message-note';
  note.setAttribute('role', 'status');

  const actions = document.createElement('div');
  actions.className = 'admin-dialog-actions';
  const link = (label, icon) => {
    const a = document.createElement('a');
    a.className = 'signup-message-send';
    a.innerHTML = `<i class="${icon}" aria-hidden="true"></i> `;
    a.append(document.createTextNode(label));
    return a;
  };
  const sms = link('رسالة SMS', 'fas fa-comment-dots');
  const whatsapp = link('واتساب', 'fab fa-whatsapp');
  whatsapp.target = '_blank';
  whatsapp.rel = 'noopener noreferrer';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'admin-dialog-cancel';
  copy.textContent = 'نسخ النص';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'admin-dialog-cancel';
  close.textContent = 'إغلاق';
  actions.append(sms, whatsapp, copy, close);

  function refresh() {
    const text = field.value.trim();
    const links = signupMessageLinks(contact, text);
    for (const [a, href] of [[sms, links.sms], [whatsapp, links.whatsapp]]) {
      a.hidden = !href;
      if (href && text) a.href = href;
      else a.removeAttribute('href');
      a.setAttribute('aria-disabled', text ? 'false' : 'true');
    }
    if (!links.sms) note.textContent = 'الرقم مش رقم جوال من هون، فانسخ النص وابعته بنفسك.';
    else if (!text) note.textContent = 'اكتب الرسالة أول.';
    else note.textContent = '';
  }

  signupMessageChoices(contact).forEach((choice, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'signup-message-choice';
    button.textContent = choice.label;
    button.setAttribute('aria-pressed', index === 0 ? 'true' : 'false');
    button.addEventListener('click', () => {
      for (const other of choices.children) other.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      field.value = choice.text;
      refresh();
      field.focus();
    });
    if (index === 0) field.value = choice.text;
    choices.append(button);
  });

  field.addEventListener('input', refresh);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(field.value.trim());
      note.textContent = 'تم نسخ النص ✔';
    } catch (_) {
      field.select();
      note.textContent = 'النص محدّد: انسخه بـ Ctrl+C.';
    }
  });

  const previousFocus = document.activeElement;
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeBox();
    }
  }
  function closeBox() {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
  }
  close.addEventListener('click', closeBox);
  document.addEventListener('keydown', onKey, true);

  box.append(head, to, choices, field, note, actions);
  overlay.append(box);
  document.body.append(overlay);
  refresh();
  (sms.hidden ? copy : sms).focus();
}

// ---- The refusal's reason: ready buttons (the owner, 2026-12-20) ----
// Like the acceptance's ready texts: the reasons a sign-up is usually refused
// are buttons, several can be picked (a wrong name and an unclear ID), a line
// can be added, and what reaches the person is shown before refusing.

/** The ready reasons for a driver ('provider') or a store: [{ label, text }]. */
function signupRejectReasons(role) {
  const shared = [
    { label: 'رقم الجوال غلط', text: 'رقم الجوال غلط أو ما بيرد' },
    { label: 'المنطقة مش مغطاة', text: 'منطقتك لسّا مش مغطاة عنّا' },
    { label: 'معلومات ناقصة', text: 'في معلومات ناقصة أو غلط بالتسجيل' },
  ];
  if (role === 'store') {
    return [
      { label: 'اسم المتجر مش مزبوط', text: 'اسم المتجر مش مزبوط أو مش واضح' },
      { label: 'اسم صاحب المتجر مش مزبوط', text: 'اسم صاحب المتجر مش مزبوط، لازم يكون زي ما هو بالهوية' },
      { label: 'الموقع على الخريطة غلط', text: 'موقع المتجر على الخريطة غلط' },
      { label: 'المحافظة أو المنطقة غلط', text: 'المحافظة أو المنطقة المكتوبة مش مزبوطة' },
      { label: 'الشعار مش مناسب', text: 'الشعار أو الصورة مش واضحة أو مش مناسبة' },
      { label: 'شو بيبيع مش واضح', text: 'نوع المتجر مش واضح، احكيلنا شو بتبيع بالزبط' },
      ...shared,
      { label: 'متجر مكرر', text: 'المتجر مسجّل عنّا من قبل' },
    ];
  }
  return [
    { label: 'الاسم مش مزبوط', text: 'الاسم المكتوب مش مزبوط أو مش كامل، لازم يكون زي ما هو بالهوية' },
    { label: 'صورة الهوية مش واضحة', text: 'صورة الهوية مش واضحة أو ناقصة' },
    { label: 'الرخصة ناقصة أو منتهية', text: 'رخصة القيادة مش واضحة أو ناقصة أو منتهية' },
    { label: 'الرخصة ما بتناسب الخدمة', text: 'نوع رخصتك ما بيناسب الخدمة اللي اخترتها' },
    ...shared,
    { label: 'حساب مكرر', text: 'عندك حساب ثاني مسجّل عنّا' },
  ];
}

/**
 * The reason sent: the picked reasons, then the added line, joined «، و»
 * («الاسم مش مزبوط، وصورة الهوية مش واضحة»); spaces collapsed.
 */
function signupRejectionText(picked, extra) {
  const parts = [...(picked || []), String(extra || '')]
    .map((part) => String(part).replace(/\s+/g, ' ').trim().replace(/[.،,]+$/, ''))
    .filter(Boolean);
  return parts.map((part, index) => (index === 0 || part.startsWith('و') ? part : `و${part}`)).join('، ');
}

/**
 * Asks why a sign-up is refused. [role]: 'provider' or 'store'; [what]: the
 * request («طلب هذا السائق»). Resolves to the reason (3–300 letters), or
 * null when cancelled.
 */
function askSignupRejection({ role, what }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'admin-dialog-overlay';
    const box = document.createElement('div');
    box.className = 'admin-dialog signup-message signup-reject';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', `سبب رفض ${what}`);

    const head = document.createElement('p');
    head.className = 'admin-dialog-message';
    head.textContent = `ليش بدك ترفض ${what}؟\nاختار سبب أو أكثر، أو اكتب السبب تحت. السبب بيوصل لصاحب الطلب لما يفتح التطبيق وعلى بريده.`;

    const choices = document.createElement('div');
    choices.className = 'signup-message-choices';
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'أسباب جاهزة');

    const extra = document.createElement('textarea');
    extra.className = 'admin-dialog-input';
    extra.rows = 2;
    extra.maxLength = 300;
    extra.placeholder = 'سبب آخر أو تفصيل (اختياري)';
    extra.setAttribute('aria-label', 'سبب آخر أو تفصيل');

    const preview = document.createElement('p');
    preview.className = 'signup-reject-preview';
    preview.setAttribute('aria-live', 'polite');

    const note = document.createElement('p');
    note.className = 'signup-message-note';
    note.setAttribute('role', 'status');

    const reasons = signupRejectReasons(role);
    const picked = new Set();
    const reasonText = () => signupRejectionText(reasons.filter((_, index) => picked.has(index)).map((reason) => reason.text), extra.value);

    function refresh() {
      const text = reasonText();
      preview.textContent = text ? `رح يوصله: «${text}»` : '';
      if (text.length > 300) note.textContent = `السبب طويل (${text.length} حرف)، الحد 300. شيل سبب أو قصّر الكتابة.`;
      else note.textContent = '';
    }

    reasons.forEach((reason, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'signup-message-choice';
      button.textContent = reason.label;
      button.title = reason.text;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        if (picked.has(index)) picked.delete(index);
        else picked.add(index);
        button.setAttribute('aria-pressed', picked.has(index) ? 'true' : 'false');
        refresh();
      });
      choices.append(button);
    });
    const other = document.createElement('button');
    other.type = 'button';
    other.className = 'signup-message-choice';
    other.textContent = 'سبب آخر';
    other.addEventListener('click', () => extra.focus());
    choices.append(other);

    const actions = document.createElement('div');
    actions.className = 'admin-dialog-actions';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'admin-dialog-ok danger';
    ok.textContent = 'رفض الطلب';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'admin-dialog-cancel';
    cancel.textContent = 'إلغاء';
    actions.append(ok, cancel);

    const previousFocus = document.activeElement;
    function close(value) {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
      resolve(value);
    }
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(null);
      }
    }
    ok.addEventListener('click', () => {
      const text = reasonText();
      if (text.length < 3) {
        note.textContent = 'اختار سبب أو اكتب السبب (3 أحرف على الأقل).';
        return;
      }
      if (text.length > 300) {
        refresh();
        return;
      }
      close(text);
    });
    cancel.addEventListener('click', () => close(null));
    // A click outside the box closes it, like every popup (the owner, 2026-12-18).
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close(null);
    });
    extra.addEventListener('input', refresh);
    document.addEventListener('keydown', onKey, true);

    box.append(head, choices, extra, preview, note, actions);
    overlay.append(box);
    document.body.append(overlay);
    refresh();
    choices.firstChild.focus();
  });
}

// ---- Refusing an account deletion (the owner, 2026-12-21) ----
// Why (what the account still owes or has running is picked already), and a
// message to its owner by SMS or WhatsApp from the owner's own phone, with
// ready texts that say how to settle it. The app notification goes anyway.
// Uses main.js: deletionBlockers, adminAlert.

/** The ready reasons for [request]: what blocks it (picked), and more. */
function deletionRefusalReasons(request) {
  const blockers = typeof deletionBlockers === 'function' ? deletionBlockers(request) : [];
  return [
    ...blockers.map((blocker) => ({ label: blocker.label, text: blocker.reason, fix: blocker.fix, picked: true })),
    { label: 'لازم نحكي معه أول', text: 'بدنا نحكي معك قبل ما نحذف حسابك', picked: false },
  ];
}

/** The ready messages for [request] refused for [reason]: [{ label, text }], the last one empty. */
function deletionRefusalMessages(request, reason, fixes = []) {
  const name = String(request?.fullName || '').trim();
  const hello = name ? `أهلاً ${name}،` : 'أهلاً،';
  const why = String(reason || '').trim().replace(/[.。]+$/, '') || '…';
  const steps = signupRejectionText(fixes, '');
  const owes = fixes.some((fix) => /ادفع|سدّد/.test(fix));
  const messages = [];
  if (steps) {
    messages.push({
      label: owes ? 'مع طريقة السداد' : 'مع الخطوات',
      text: `${hello} ما قدرنا نحذف حسابك بسويفورا لأنه ${why}. ${steps}، وبعدها ابعت طلب الحذف من جديد من التطبيق. لأي سؤال ردّ على هالرسالة.`,
    });
  }
  messages.push(
    { label: 'قصيرة', text: `${hello} ما تمت الموافقة على حذف حسابك بسويفورا. السبب: ${why}. حسابك لسّا شغّال.` },
    { label: 'اتصل فينا', text: `${hello} بخصوص طلب حذف حسابك بسويفورا: ${why}. ردّ على هالرسالة أو احكينا لنساعدك.` },
    { label: 'رسالة من عندي', text: '' },
  );
  return messages;
}

/**
 * The refusal box for [request]. [decline](reason) refuses it on the server
 * and resolves to its answer ({ success, message }); a message is opened on
 * the owner's phone only once it is refused.
 */
function showDeletionRefusal(request, decline) {
  const overlay = document.createElement('div');
  overlay.className = 'admin-dialog-overlay';
  const box = document.createElement('div');
  box.className = 'admin-dialog signup-message deletion-refusal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'رفض طلب حذف الحساب');

  const role = { provider: 'سائق', store: 'متجر' }[request.role] || 'زبون';
  const head = document.createElement('p');
  head.className = 'admin-dialog-message';
  head.textContent = `رفض حذف حساب ${request.fullName || ''} (${role} · ID ${request.publicId || '—'})\nاختار ليش، والرسالة اللي بتوصله. السبب بيوصله إشعار بالتطبيق لحاله.`;

  const title = (text) => {
    const p = document.createElement('p');
    p.className = 'deletion-refusal-step';
    p.textContent = text;
    return p;
  };

  const reasons = deletionRefusalReasons(request);
  const picked = new Set(reasons.map((reason, index) => (reason.picked ? index : -1)).filter((index) => index >= 0));
  const reasonButtons = document.createElement('div');
  reasonButtons.className = 'signup-message-choices';
  reasonButtons.setAttribute('role', 'group');
  reasonButtons.setAttribute('aria-label', 'ليش');
  const extra = document.createElement('textarea');
  extra.className = 'admin-dialog-input';
  extra.rows = 2;
  extra.maxLength = 300;
  extra.placeholder = 'سبب آخر أو تفصيل (اختياري)';
  extra.setAttribute('aria-label', 'سبب آخر أو تفصيل');

  const messageButtons = document.createElement('div');
  messageButtons.className = 'signup-message-choices';
  messageButtons.setAttribute('role', 'group');
  messageButtons.setAttribute('aria-label', 'رسائل جاهزة');
  const field = document.createElement('textarea');
  field.className = 'admin-dialog-input';
  field.rows = 5;
  field.maxLength = 600;
  field.setAttribute('aria-label', 'نص الرسالة');

  const to = document.createElement('p');
  to.className = 'signup-message-to';
  to.textContent = `إلى: ${request.fullName || '—'}`;
  const phone = document.createElement('bdi');
  phone.dir = 'ltr';
  phone.textContent = request.phone ? ` (${request.phone})` : '';
  to.append(phone);

  const note = document.createElement('p');
  note.className = 'signup-message-note';
  note.setAttribute('role', 'status');

  const actions = document.createElement('div');
  actions.className = 'admin-dialog-actions';
  const button = (label, className, icon = '') => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    if (icon) element.innerHTML = `<i class="${icon}" aria-hidden="true"></i> `;
    element.append(document.createTextNode(label));
    return element;
  };
  const sms = button('ارفض وابعت SMS', 'signup-message-send', 'fas fa-comment-dots');
  const whatsapp = button('ارفض وابعت واتساب', 'signup-message-send', 'fab fa-whatsapp');
  const only = button('ارفض بس (إشعار بالتطبيق)', 'admin-dialog-cancel');
  const cancel = button('إلغاء', 'admin-dialog-cancel');
  actions.append(sms, whatsapp, only, cancel);

  const reasonText = () => signupRejectionText(reasons.filter((_, index) => picked.has(index)).map((reason) => reason.text), extra.value);
  const fixes = () => reasons.filter((reason, index) => picked.has(index) && reason.fix).map((reason) => reason.fix);
  const contact = { international: request.phoneInternational || '' };
  let chosen = 0;
  let edited = false;

  function drawMessages() {
    const messages = deletionRefusalMessages(request, reasonText(), fixes());
    chosen = Math.min(chosen, messages.length - 1);
    messageButtons.replaceChildren(...messages.map((message, index) => {
      const choice = button(message.label, 'signup-message-choice');
      choice.setAttribute('aria-pressed', String(index === chosen));
      choice.addEventListener('click', () => {
        chosen = index;
        edited = false;
        drawMessages();
        field.focus();
      });
      return choice;
    }));
    if (!edited) field.value = messages[chosen].text;
    refresh();
  }

  function refresh() {
    const links = signupMessageLinks(contact, field.value.trim());
    sms.hidden = !links.sms;
    whatsapp.hidden = !links.whatsapp;
    const reason = reasonText();
    if (reason.length > 300) note.textContent = `السبب طويل (${reason.length} حرف)، الحد 300.`;
    else if (!links.sms) note.textContent = request.phone ? 'الرقم مش رقم جوال من هون: انسخ النص وابعته بنفسك.' : 'ما في رقم هاتف لهالحساب: بيوصله إشعار بالتطبيق بس.';
    else note.textContent = '';
  }

  reasons.forEach((reason, index) => {
    const choice = button(reason.label, 'signup-message-choice');
    choice.setAttribute('aria-pressed', String(picked.has(index)));
    choice.addEventListener('click', () => {
      if (picked.has(index)) picked.delete(index);
      else picked.add(index);
      choice.setAttribute('aria-pressed', String(picked.has(index)));
      drawMessages();
    });
    reasonButtons.append(choice);
  });
  extra.addEventListener('input', drawMessages);
  field.addEventListener('input', () => { edited = true; refresh(); });

  const previousFocus = document.activeElement;
  function close() {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
  }
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  let busy = false;
  async function refuse(channel) {
    if (busy) return;
    const reason = reasonText();
    if (reason.length < 3) {
      note.textContent = 'اختار سبب أو اكتب السبب (3 أحرف على الأقل).';
      return;
    }
    if (reason.length > 300) return refresh();
    const text = field.value.trim();
    if (channel !== 'app' && !text) {
      note.textContent = 'اكتب الرسالة أول.';
      return;
    }
    const links = signupMessageLinks(contact, text);
    // Opened now, while the click counts, so the browser lets it open.
    const tab = channel === 'whatsapp' ? window.open('', '_blank') : null;
    busy = true;
    note.textContent = 'جاري الرفض…';
    let answer;
    try {
      answer = await decline(reason);
    } catch (_) {
      answer = { success: false, message: 'حدث خطأ' };
    }
    busy = false;
    if (!answer?.success) {
      if (tab) tab.close();
      note.textContent = answer?.message || 'تعذر رفض الطلب';
      return;
    }
    close();
    if (channel === 'whatsapp' && tab) {
      tab.opener = null;
      tab.location.href = links.whatsapp;
    } else if (channel === 'sms' && links.sms) {
      window.location.href = links.sms;
    }
    adminAlert(answer.message || 'رُفض الطلب');
  }

  sms.addEventListener('click', () => refuse('sms'));
  whatsapp.addEventListener('click', () => refuse('whatsapp'));
  only.addEventListener('click', () => refuse('app'));
  cancel.addEventListener('click', close);
  // A click outside the box closes it, like every popup (the owner, 2026-12-18).
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  document.addEventListener('keydown', onKey, true);

  box.append(head, title('١) ليش؟ (اللي عليه من حسابه مختار)'), reasonButtons, extra, title('٢) الرسالة (SMS أو واتساب من جوالك)'), messageButtons, field, to, note, actions);
  overlay.append(box);
  document.body.append(overlay);
  drawMessages();
  (sms.hidden ? only : sms).focus();
}
