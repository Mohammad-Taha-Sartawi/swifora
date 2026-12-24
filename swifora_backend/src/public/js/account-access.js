// In a driver's, a customer's or a store's file (the owner, 2026-12-24):
//  - «تطبيقه وإشعاراته»: the app he has, how he signs in, when he was last
//    here and whether notifications reach him, with what to tell him; and
//    «خرّجه من كل أجهزته» for a lost or stolen phone;
//  - «منع من إشي واحد»: the chat or the ratings stopped for him alone, with a
//    reason, open or for some days.
// The server: services/accountAccessRoutes.js.
// Uses main.js: adminFetch, adminAlert, adminConfirm, escapeHtml,
// formatDisplayDateTime, accountSection, accountFields, accountChip,
// accountActionButton, showPopup, closeListModal; freeze-days.js:
// freezeLengthFields, chosenFreezeLength, bindFreezeLength.
const ACCESS_PATHS = Object.freeze({ driver: 'drivers', user: 'users', store: 'stores' });
const ACCESS_PLATFORMS = Object.freeze({ android: 'أندرويد', ios: 'آيفون' });
const ACCESS_APP_STORES = Object.freeze({ android: 'Google Play', ios: 'App Store' });
const STOP_REASON_MAX = 300;
const STOP_THINGS = Object.freeze({
  chat: {
    name: 'المحادثة',
    allowed: 'مسموحة',
    stop: 'وقّف عنه المحادثة',
    back: 'رجّعله المحادثة',
    hint: 'ما بيقدر يبعت رسائل ولا صور بمحادثات الطلبات. بيضل يقرأ الرسائل ويتصل، ومحادثة الدعم ما بتتأثر.',
    reasons: ['كلام غير لائق', 'رسائل مزعجة', 'صور غير لائقة', 'اتفاق على السعر برّا التطبيق'],
  },
  rating: {
    name: 'التقييم',
    allowed: 'مسموح',
    stop: 'وقّف عنه التقييم',
    back: 'رجّعله التقييم',
    hint: 'ما بيقدر يبعت تقييم أو تعليق جديد. تقييماته القديمة بتضل، وطلباته ماشية عادي.',
    reasons: ['تقييمات مش صحيحة', 'كلام غير لائق بالتعليق', 'تقييمات للضغط أو الانتقام'],
  },
});

function accountAccessUrl(kind, id, rest) {
  return `/admin/${ACCESS_PATHS[kind]}/${encodeURIComponent(id)}/${rest}`;
}

/** The two sections as the file is drawn; loadAccountAccess fills them. */
function accountAccessSections(kind, id, name) {
  const waiting = (part) => `<div data-access-part="${part}" data-access-kind="${escapeHtml(kind)}" data-access-id="${escapeHtml(id)}" data-access-name="${escapeHtml(name || '')}"><p class="acct-notes-empty">جاري التحميل...</p></div>`;
  return [
    accountSection({ key: 'app', icon: 'mobile-screen-button', title: 'تطبيقه وإشعاراته', fields: waiting('app') }),
    accountSection({ key: 'stops', icon: 'ban', title: 'منع من إشي واحد', note: 'بدون ما نجمّد حسابه', fields: waiting('stops') }),
  ].join('');
}

/** { value, advice }: the version in words, and what to tell him ('' for nothing). */
function appVersionText({ state, platform, build, newest }) {
  if (state === 'new') return { value: `${accountChip('أحدث نسخة', 'ok')} ${escapeHtml(build)}`, advice: '' };
  if (state === 'old') {
    return {
      value: `${accountChip('نسخة قديمة', 'warn')} ${escapeHtml(build || 'بدون رقم')} <small>(الأحدث ${escapeHtml(newest)})</small>`,
      advice: `خليه يحدّث التطبيق من ${ACCESS_APP_STORES[platform]}.`,
    };
  }
  return {
    value: `مش معروفة <small>(${platform ? 'ما بنعرف أحدث نسخة لنقارن' : 'ما في جوال مسجّل على حسابه'})</small>`,
    advice: '',
  };
}

/** The same for the notifications. What the phone's own settings say never reaches the server. */
function pushText({ state, at }) {
  const when = at ? escapeHtml(formatDisplayDateTime(at)) : '';
  const openAgain = 'خليه يشغّل الإشعارات من إعدادات جواله، ويفتح التطبيق ويفوت على حسابه.';
  return {
    ok: {
      value: `${accountChip('جواله مسجّل', 'ok')} <small>آخر إشعار طلع لجواله: ${when}</small>`,
      advice: 'إذا بيقول ما بيوصله إشي: خليه يشغّل الإشعارات من إعدادات جواله. هاي ما بتبيّن عنا.',
    },
    registered: {
      value: `${accountChip('جواله مسجّل', 'ok')} <small>ولسا ما انبعتله إشعار من وقت ما بلّشنا نسجّل</small>`,
      advice: 'إذا بيقول ما بيوصله إشي: خليه يشغّل الإشعارات من إعدادات جواله. هاي ما بتبيّن عنا.',
    },
    failed: {
      value: `${accountChip('آخر إشعار ما وصل', 'warn')} <small>${when}</small>`,
      advice: 'خليه يفتح التطبيق مرة، وإذا ضلّت هيك يحدّثه.',
    },
    dropped: {
      value: `${accountChip('الإشعارات ما بتوصله', 'bad')} <small>جواله ما عاد يستقبل من ${when} (غالباً حذف التطبيق)</small>`,
      advice: openAgain,
    },
    none: { value: `${accountChip('الإشعارات ما بتوصله', 'bad')} <small>ما في جوال مسجّل</small>`, advice: openAgain },
  }[state];
}

/**
 * The ways he can sign in, and what to tell one who came by Google or Apple:
 * his account may have no password he knows, and the server cannot tell.
 */
function signInText({ google, apple, demo }) {
  const password = demo ? 'باسم المستخدم وكلمة السر' : 'بالإيميل وكلمة السر';
  const ways = [google && 'Google', apple && 'Apple', google || apple ? `${password} (إذا عمل وحدة)` : password].filter(Boolean);
  return {
    value: escapeHtml(ways.join(' · ')),
    advice: google || apple
      ? `إذا فتح حسابه من ${google ? 'Google' : 'Apple'} وما بيعرف كلمة سر: يفوت من نفس الزر، أو يعمل وحدة من «نسيت كلمة المرور».`
      : '',
  };
}

/** Which version of the terms or the privacy policy he accepted, and whether he is asked for a newer one. */
function legalAcceptedText({ accepted, owes }) {
  const last = accepted
    ? `وافق على نسخة ${escapeHtml(accepted.number)} <small>${escapeHtml(formatDisplayDateTime(accepted.at))} ${accepted.via === 'signup' ? 'لما فتح حسابه' : 'من التطبيق'}</small>`
    : 'ما في موافقة مسجّلة <small>(بلّشنا نسجّل الموافقات من آخر تحديث للسيرفر)</small>';
  return owes ? `${accountChip(`لسا ما وافق على نسخة ${owes}`, 'warn')} ${last}` : last;
}

function accountAppHtml(kind, id, name, data) {
  const [app, push, signIn] = [appVersionText(data.app), pushText(data.push), signInText(data.signIn)];
  const device = [ACCESS_PLATFORMS[data.app.platform], data.onWeb && 'آخر مرة فتح من الرابط (ويب)'].filter(Boolean).join(' · ');
  const advice = [app.advice, push.advice, signIn.advice].filter(Boolean);
  return `${accountFields([
    ['نسخة التطبيق', app.value],
    ['جواله', escapeHtml(device || 'مش معروف')],
    ['كيف بيدخل', signIn.value],
    ['آخر مرة شفناه', escapeHtml(data.lastSeenAt ? formatDisplayDateTime(data.lastSeenAt) : 'مش معروف')],
    ['الإشعارات', push.value],
    ...(data.legal || []).map((text) => [text.title, legalAcceptedText(text)]),
    data.signedOut && ['آخر مرة خرّجناه من كل أجهزته', `${escapeHtml(formatDisplayDateTime(data.signedOut.at))}${data.signedOut.by ? ` <small>${escapeHtml(data.signedOut.by)}</small>` : ''}`],
  ])}
    ${advice.length ? `<p class="freeze-hint">شو تحكيله: ${advice.map(escapeHtml).join('<br>')}</p>` : ''}
    <div class="acct-actions">${accountActionButton('signOutAccount', [kind, id, name], 'خرّجه من كل أجهزته', 'right-from-bracket', 'freeze')}</div>`;
}

function accountStopsHtml(kind, id, name, stops) {
  return Object.entries(STOP_THINGS).map(([what, words]) => {
    const stop = stops[what];
    const args = [kind, id, name, what, stop?.at || ''];
    if (!stop?.on) {
      return `${accountFields([[words.name, `${accountChip(words.allowed, 'ok')}${stop ? ` <small>كان ممنوع، وخلص الوقف ${escapeHtml(formatDisplayDateTime(stop.until))}</small>` : ''}`]])}
        <div class="acct-actions">${accountActionButton('stopAccountThing', args, words.stop, 'ban', 'freeze')}</div>`;
    }
    return `${accountFields([
      [words.name, accountChip(stop.until ? `ممنوع لحد ${formatDisplayDateTime(stop.until)}` : 'ممنوع لحد ما نرجّعه', 'bad', 'ban')],
      ['السبب', escapeHtml(stop.reason)],
      ['من', `${escapeHtml(formatDisplayDateTime(stop.at))}${stop.by ? ` · ${escapeHtml(stop.by)}` : ''}`],
    ])}
      <div class="acct-actions">${accountActionButton('giveBackAccountThing', args, words.back, 'rotate-left', 'activate')}${accountActionButton('stopAccountThing', args, 'غيّر السبب أو المدة', 'calendar-day')}</div>`;
  }).join('');
}

/** On top of the file, beside its state: what is stopped now. */
function showStopChips(container, stops) {
  const chips = container.querySelector?.('.acct-chips');
  if (!chips) return;
  chips.querySelectorAll('[data-stop-chip]').forEach((chip) => chip.remove());
  Object.entries(STOP_THINGS).filter(([what]) => stops[what]?.on).forEach(([, words]) => {
    chips.insertAdjacentHTML('beforeend', `<span data-stop-chip>${accountChip(`${words.name}: ممنوع`, 'bad', 'ban')}</span>`);
  });
}

/** Fills the two sections of the file in [container]; again after a change. */
async function loadAccountAccess(container) {
  const parts = container?.querySelectorAll ? [...container.querySelectorAll('[data-access-part]')] : [];
  if (parts.length === 0) return;
  const { accessKind: kind, accessId: id, accessName: name } = parts[0].dataset;
  try {
    const res = await adminFetch(accountAccessUrl(kind, id, 'access'));
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error('load');
    parts.forEach((part) => {
      part.innerHTML = part.dataset.accessPart === 'app'
        ? accountAppHtml(kind, id, name, data)
        : accountStopsHtml(kind, id, name, data.stops);
    });
    showStopChips(container, data.stops);
  } catch (_) {
    parts.forEach((part) => {
      part.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل هالقسم. افتح الملف كمان مرة.</p>';
    });
  }
}

/** Every open file of the account shows what is true now (on its page, or in a popup). */
function refreshAccountAccess(kind, id) {
  document.querySelectorAll('.acct-page').forEach((file) => {
    if (file.dataset.account === kind && file.dataset.accountId === String(id)) loadAccountAccess(file);
  });
}

async function sendAccountAccess(url, method, body) {
  const res = await adminFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message);
  return data;
}

/** «وقّف عنه …», and changing one that holds: why, and until when. [seen]: since when it is stopped on the screen. */
function openStopWindow(kind, id, name, what, seen) {
  const words = STOP_THINGS[what];
  if (!words) return;
  document.getElementById('listModalTitle').textContent = words.stop;
  document.getElementById('listModalSub').textContent = name || '';
  document.getElementById('listModalContent').innerHTML = `
    <form class="freeze-form" id="stopThingForm" novalidate>
      <p class="freeze-hint">${escapeHtml(words.hint)} بيوصله إشعار فيه السبب والمدة.</p>
      <div class="freeze-chips">${words.reasons.map((reason) => `<button type="button" class="freeze-chip" data-stop-reason="${escapeHtml(reason)}">${escapeHtml(reason)}</button>`).join('')}</div>
      <div class="form-group">
        <label class="freeze-label" for="stopThingReason">السبب <span class="freeze-optional">(بيوصله)</span></label>
        <textarea id="stopThingReason" rows="2" maxlength="${STOP_REASON_MAX}" placeholder="اكتب السبب أو اختار من فوق"></textarea>
      </div>
      ${freezeLengthFields('', 'مفتوح: لحد ما نرجّعه إحنا')}
      <p class="form-error" id="stopThingError" role="alert"></p>
      <div class="freeze-actions"><button type="submit" class="action-btn freeze" id="stopThingSubmit"><i class="fas fa-ban" aria-hidden="true"></i> ${escapeHtml(words.stop)}</button></div>
    </form>`;
  showPopup(document.getElementById('listModal'));
  const [form, reason, error, submit] = ['Form', 'Reason', 'Error', 'Submit'].map((part) => document.getElementById(`stopThing${part}`));
  bindFreezeLength(form, () => { error.textContent = ''; });
  form.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-stop-reason]');
    if (chip) reason.value = chip.dataset.stopReason;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = chosenFreezeLength(form);
    const why = reason.value.replace(/\s+/g, ' ').trim();
    error.textContent = why.length < 3 ? 'اكتب السبب: 3 أحرف على الأقل.' : chosen.error || '';
    if (error.textContent) return;
    submit.disabled = true;
    try {
      const data = await sendAccountAccess(accountAccessUrl(kind, id, `stops/${what}`), 'PUT', {
        stopped: true, reason: why, days: chosen.days, seen: seen || '',
      });
      closeListModal();
      adminAlert(data.message);
      refreshAccountAccess(kind, id);
    } catch (problem) {
      error.textContent = problem.message || 'ما قدرنا نحفظ. جرّب كمان مرة.';
      submit.disabled = false;
    }
  });
}

async function giveBackThing(kind, id, name, what, seen) {
  const words = STOP_THINGS[what];
  if (!words || !await adminConfirm(`${words.back}: ${name}؟ بيوصله إشعار إنها رجعت.`)) return;
  try {
    const data = await sendAccountAccess(accountAccessUrl(kind, id, `stops/${what}`), 'PUT', { stopped: false, seen });
    adminAlert(data.message);
  } catch (problem) {
    adminAlert(problem.message || 'ما قدرنا نحفظ. جرّب كمان مرة.');
  }
  refreshAccountAccess(kind, id);
}

/** What exactly happens, before it does. A driver with an order gets a warning first. */
function signOutQuestion(name, runningOrders) {
  return [
    runningOrders > 0 ? `انتبه: السائق معه طلب هلأ. لحد ما يفوت كمان مرة ما بيوصله إشعار، والزبون ما بيشوف مكانه. الأحسن تتصل فيه أول.\n` : '',
    `بدك تخرّج ${name || 'صاحب الحساب'} من كل أجهزته؟`,
    '• بيطلع هلأ من كل جوال ومن الرابط، وما بتوصل الإشعارات للأجهزة القديمة.',
    '• بيقدر يفوت كمان مرة عادي بكلمة سره أو Google أو Apple. إذا حدا ثاني بيعرف كلمة سره، غيّرها كمان.',
    '• حسابه ما بيتجمّد، وطلباته بتضل زي ما هي.',
  ].filter(Boolean).join('\n');
}

let signingOut = false;
async function confirmSignOut(kind, id, name) {
  if (signingOut) return;
  signingOut = true;
  try {
    // Read now, not when the file was opened: he may have taken an order since.
    const res = await adminFetch(accountAccessUrl(kind, id, 'access'));
    const now = await res.json();
    if (!res.ok || !now.success) throw new Error(now.message);
    if (!await adminConfirm(signOutQuestion(name, now.runningOrders))) return;
    const data = await sendAccountAccess(accountAccessUrl(kind, id, 'sign-out'), 'POST', {
      seen: now.signedOut?.at || '', force: now.runningOrders > 0,
    });
    adminAlert(data.message);
  } catch (problem) {
    adminAlert(problem.message || 'ما قدرنا نخرّجه. جرّب كمان مرة.');
  } finally {
    signingOut = false;
  }
  refreshAccountAccess(kind, id);
}
