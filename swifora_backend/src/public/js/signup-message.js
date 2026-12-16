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
