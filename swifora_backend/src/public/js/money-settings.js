// The owner's money settings, each a page of its own (2026-12-24): how to pay
// the platform, the lowest delivery price and its buttons, the free days of
// new accounts, the refusals before a freeze, the times of store orders,
// support's hours and names, the addresses of the app's «تواصل معنا», an
// order's times and limits, and how the app's ads show. The server
// (routes/adminMoneySettings.js) checks what is typed and says what is wrong.
// Uses main.js: adminFetch, adminConfirm, minutesCount, renderHoursEditor,
// readHoursEditor, STORE_WEEKDAYS, supportSignatureText.
(function moneySettings() {
  const field = (id) => document.getElementById(id);
  const typed = (id) => String(field(id)?.value || '').trim();
  const EMPTY = 'فاضي';
  const PREP_BOXES = [1, 2, 3, 4, 5, 6, 7, 8];

  // «تواصل معنا», in the app's order: field -> its box and its name.
  const CONTACT_LINKS = Object.freeze({
    whatsapp: ['contactWhatsapp', 'واتساب'],
    phone: ['contactPhone', 'الهاتف'],
    facebook: ['contactFacebook', 'فيسبوك'],
    instagram: ['contactInstagram', 'إنستغرام'],
    tiktok: ['contactTiktok', 'تيك توك'],
    threads: ['contactThreads', 'ثريدز'],
    whatsappChannel: ['contactWhatsappChannel', 'قناة الواتساب'],
    email: ['contactEmail', 'الإيميل'],
    website: ['contactWebsite', 'الموقع'],
  });

  // ---- «أسماء الدعم» ----
  const SUPPORT_NAMES = Object.freeze({
    staffTitle: ['supportStaffTitle', 'صفة الموظفات'],
    managerName: ['supportManagerName', 'اسم المدير'],
    managerTitle: ['supportManagerTitle', 'صفة المدير'],
    aiName: ['supportAiName', 'اسم المساعدة'],
    aiMore: ['supportAiMore', 'إضافة على صفة المساعدة'],
    endText: ['supportEndText', 'جملة النهاية'],
  });

  function supportNameRow(name) {
    const row = document.createElement('div');
    row.className = 'support-name';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 30;
    input.dir = 'auto';
    input.value = name;
    input.setAttribute('aria-label', 'اسم موظفة');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'action-btn danger';
    remove.textContent = 'احذفه';
    remove.addEventListener('click', () => { row.remove(); previewSupportNames(); });
    row.append(input, remove);
    return row;
  }

  const supportNamesTyped = () => [...field('supportNamesList').querySelectorAll('input')].map((input) => input.value.trim()).filter(Boolean);

  /** The names as the app writes them on a line. */
  function previewSupportNames() {
    const more = typed('supportAiMore');
    field('supportNamesPreview').textContent = [
      { name: supportNamesTyped()[0], title: typed('supportStaffTitle') },
      { name: typed('supportManagerName'), title: typed('supportManagerTitle') },
      { name: typed('supportAiName'), title: `مساعدة ذكاء اصطناعي${more ? ` ${more}` : ''}` },
    ].map(supportSignatureText).filter(Boolean).join('، ');
  }

  field('supportNamesAdd')?.addEventListener('click', () => {
    const row = supportNameRow('');
    field('supportNamesList').append(row);
    row.querySelector('input').focus();
  });
  field('supportNamesForm')?.addEventListener('input', previewSupportNames);

  /** A form of whole numbers: value's name -> [its box, its name, its unit]. */
  const numbersForm = (form, boxes) => ({
    form,
    fill(value) { Object.entries(boxes).forEach(([key, [id]]) => { field(id).value = value[key]; }); },
    read: () => Object.fromEntries(Object.entries(boxes).map(([key, [id]]) => [key, typed(id)])),
    parts: (value) => Object.entries(boxes).map(([key, [, label, unit]]) => [label, `${value[key]} ${unit}`]),
  });

  // Each: how its form is filled and read, and its values with their names
  // for the «من … إلى …» question.
  const SETTINGS = {
    'order-times': numbersForm('orderTimesForm', {
      offerMinutes: ['orderTimesOffer', 'عرض السائق مفتوح', 'دقيقة'],
      unansweredMinutes: ['orderTimesUnanswered', 'بنستنى عروض', 'دقيقة'],
      resendMinutes: ['orderTimesResend', 'بعد «ابعته كمان مرة» بنستنى', 'دقيقة'],
      confirmMinutes: ['orderTimesConfirm', 'الطلب بيكتمل لحاله بعد', 'دقيقة'],
    }),
    'late-orders': numbersForm('lateOrdersForm', {
      acceptedHours: ['lateAcceptedHours', 'سائق أخذه وما بلّش', 'ساعة'],
      fulfillingHours: ['lateFulfillingHours', 'بالطريق وما وصل', 'ساعة'],
    }),
    'cannot-deliver-limit': numbersForm('cannotDeliverLimitForm', {
      times: ['cannotDeliverTimes', 'كم مرة مسموح', 'مرة'],
      days: ['cannotDeliverDays', 'خلال كم يوم', 'يوم'],
    }),
    'ad-display': numbersForm('adDisplayForm', {
      seconds: ['adDisplaySeconds', 'كل إعلان بيضل', 'ثانية'],
      count: ['adDisplayCount', 'كم إعلان بيظهر', 'إعلان'],
    }),
    'payment-contact': {
      form: 'paymentContactForm',
      fill(value) {
        field('payContactWhatsapp').value = value.whatsapp;
        field('payContactBankName').value = value.bank.name;
        field('payContactBankHolder').value = value.bank.holder;
        field('payContactBankAccount').value = value.bank.account;
        field('payContactWalletName').value = value.wallet.name;
        field('payContactWalletNumber').value = value.wallet.number;
      },
      read: () => ({
        whatsapp: typed('payContactWhatsapp'),
        bank: { name: typed('payContactBankName'), holder: typed('payContactBankHolder'), account: typed('payContactBankAccount') },
        wallet: { name: typed('payContactWalletName'), number: typed('payContactWalletNumber') },
      }),
      parts: (value) => [
        ['واتساب الدفع', value.whatsapp || 'الرقم المكتوب بالتطبيق'],
        ['اسم البنك', value.bank.name || EMPTY],
        ['صاحب الحساب', value.bank.holder || EMPTY],
        ['رقم الحساب أو IBAN', value.bank.account || EMPTY],
        ['اسم المحفظة', value.wallet.name || EMPTY],
        ['رقم المحفظة', value.wallet.number || EMPTY],
      ],
    },
    'offer-pricing': {
      form: 'offerPricingForm',
      fill(value) {
        field('offerMinPrice').value = value.minPrice;
        [1, 2, 3, 4].forEach((n) => { field(`offerQuick${n}`).value = value.quickPrices[n - 1] ?? ''; });
      },
      read: () => ({
        minPrice: typed('offerMinPrice'),
        quickPrices: [1, 2, 3, 4].map((n) => typed(`offerQuick${n}`)).filter(Boolean),
      }),
      parts: (value) => [
        ['أقل سعر توصيل', `${value.minPrice} ₪`],
        ['أزرار الأسعار', value.quickPrices.join('، ')],
      ],
    },
    'free-days': {
      form: 'freeDaysForm',
      fill(value) {
        field('freeDaysDrivers').value = value.drivers;
        field('freeDaysStores').value = value.stores;
      },
      read: () => ({ drivers: typed('freeDaysDrivers'), stores: typed('freeDaysStores') }),
      parts: (value) => [
        ['السائق الجديد', `${value.drivers} يوم مجاني`],
        ['المتجر الجديد', `${value.stores} يوم مجاني`],
      ],
    },
    'payment-code-hours': {
      form: 'paymentCodeHoursForm',
      fill(value) { field('paymentCodeHours').value = value.hours; },
      read: () => ({ hours: typed('paymentCodeHours') }),
      parts: (value) => [['رمز الدفع بيشتغل', `${value.hours} ساعة`]],
    },
    'refusal-limit': {
      form: 'refusalLimitForm',
      fill(value) { field('refusalFreezeAt').value = value.freezeAt; },
      read: () => ({ freezeAt: typed('refusalFreezeAt') }),
      parts: (value) => [['الحساب بيتجمّد عند الرفض رقم', String(value.freezeAt)]],
    },
    'store-times': {
      form: 'storeTimesForm',
      // «رجّع للعادي» fills the usual times; «حفظ» still asks and saves.
      reset: 'storeTimesReset',
      usual: 'storeTimesUsual',
      fill(value) {
        field('storeTimesStore').value = value.storeMinutes;
        field('storeTimesCustomer').value = value.customerMinutes;
        PREP_BOXES.forEach((n) => { field(`storeTimesPrep${n}`).value = value.prepChoices[n - 1] ?? ''; });
      },
      read: () => ({
        storeMinutes: typed('storeTimesStore'),
        customerMinutes: typed('storeTimesCustomer'),
        prepChoices: PREP_BOXES.map((n) => typed(`storeTimesPrep${n}`)).filter(Boolean),
      }),
      parts: (value) => [
        ['المتجر معه يرد', minutesCount(value.storeMinutes)],
        ['الزبون معه يوافق', minutesCount(value.customerMinutes)],
        ['أوقات التحضير بالدقايق', value.prepChoices.join('، ')],
      ],
    },
    'support-hours': {
      form: 'supportHoursForm',
      fill(value) {
        field('supportHoursOn').value = value.enabled ? 'on' : 'off';
        renderHoursEditor(field('supportHoursDays'), value.hours);
        // «بلا ساعات دوام» is this page's own on and off.
        field('supportHoursDays').querySelector('[data-hours-none]').closest('label').remove();
        field('supportHoursText').value = value.text;
        field('supportHoursTextEn').value = value.textEn;
      },
      // A half-filled day is said here; the server checks the rest.
      read() {
        const { hours, error } = readHoursEditor(field('supportHoursDays'));
        return {
          error,
          enabled: field('supportHoursOn').value === 'on',
          hours: hours || STORE_WEEKDAYS.map(() => []),
          text: typed('supportHoursText'),
          textEn: typed('supportHoursTextEn'),
        };
      },
      parts: (value) => [
        ['دوام الدعم', value.enabled ? 'شغّال' : 'مطفي'],
        ...STORE_WEEKDAYS.map((name, day) => [name, value.hours[day].map(({ from, to }) => `${from} - ${to}`).join('، ') || 'مسكّر']),
        ['نص الرسالة', value.text],
        ['النص الإنجليزي', value.textEn || EMPTY],
      ],
    },
    'support-names': {
      form: 'supportNamesForm',
      fill(value) {
        field('supportNamesList').replaceChildren(...value.names.map(supportNameRow));
        Object.entries(SUPPORT_NAMES).forEach(([key, [id]]) => { field(id).value = value[key]; });
        previewSupportNames();
      },
      read: () => ({
        names: supportNamesTyped(),
        ...Object.fromEntries(Object.entries(SUPPORT_NAMES).map(([key, [id]]) => [key, typed(id)])),
      }),
      parts: (value) => [
        ['الأسماء', value.names.join('، ') || EMPTY],
        ...Object.entries(SUPPORT_NAMES).map(([key, [, label]]) => [label, value[key] || EMPTY]),
      ],
    },
    'contact-links': {
      form: 'contactLinksForm',
      fill(value) {
        Object.entries(CONTACT_LINKS).forEach(([key, [id]]) => { field(id).value = value[key] || ''; });
      },
      read: () => Object.fromEntries(Object.entries(CONTACT_LINKS).map(([key, [id]]) => [key, typed(id)])),
      parts: (value) => Object.entries(CONTACT_LINKS).map(([key, [, label]]) => [label, value[key] || EMPTY]),
    },
  };
  const loaded = {}; // setting -> { value, defaultValue, version }
  let saving = false;

  function say(form, text, tone = '') {
    const message = form.parentElement.querySelector('.settings-message');
    message.textContent = text;
    message.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  function apply(name, data) {
    loaded[name] = { value: data.value, defaultValue: data.defaultValue, version: data.version };
    SETTINGS[name].fill(data.value);
    field(SETTINGS[name].form).querySelector('button[type="submit"]').disabled = false;
    const { reset, usual, parts } = SETTINGS[name];
    if (!reset) return;
    field(usual).textContent = `العادي: ${parts(data.defaultValue).map(([label, value]) => `${label} ${value}`).join('. ')}.`;
    field(reset).disabled = false;
  }

  async function load(name) {
    const form = field(SETTINGS[name].form);
    if (!form) return;
    // Nothing is saved over a value that was not read.
    form.querySelector('button[type="submit"]').disabled = true;
    say(form, 'جاري التحميل...');
    try {
      const res = await adminFetch(`/admin/money-settings/${name}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error('load');
      apply(name, data);
      say(form, '');
    } catch (_) {
      say(form, 'ما قدرنا نحمّل الإعداد. سكّر الشاشة وافتحها من جديد.', 'error');
    }
  }

  /** «أقل سعر توصيل: من 9 ₪ إلى 10 ₪», a line for each thing that changes. */
  function changeLines(name, next) {
    const before = SETTINGS[name].parts(loaded[name].value);
    return SETTINGS[name].parts(next)
      .map(([label, to], index) => [label, before[index][1], to])
      .filter(([, from, to]) => from !== to)
      .map(([label, from, to]) => `${label}: من «${from}» إلى «${to}»`);
  }

  async function save(name, form) {
    if (saving || !loaded[name]) return;
    const { error, ...next } = SETTINGS[name].read();
    if (error) { say(form, error, 'error'); return; }
    const lines = changeLines(name, next);
    if (lines.length === 0) { say(form, 'ما تغيّر إشي.'); return; }
    if (!await adminConfirm(`بدك تحفظ هالتغيير؟\n${lines.join('\n')}`)) return;
    saving = true;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    say(form, 'جاري الحفظ...');
    try {
      const res = await adminFetch(`/admin/money-settings/${name}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...next, version: loaded[name].version }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        say(form, data.message || 'ما انحفظ. جرّب كمان مرة.', 'error');
        return;
      }
      apply(name, data);
      say(form, `انحفظ. ${data.message}`, 'success');
    } catch (_) {
      say(form, 'ما انحفظ. تأكد من الإنترنت وجرّب كمان مرة.', 'error');
    } finally {
      saving = false;
      button.disabled = false;
    }
  }

  for (const [name, setting] of Object.entries(SETTINGS)) {
    field(setting.form)?.addEventListener('submit', (event) => {
      event.preventDefault();
      save(name, event.currentTarget);
    });
    // «رجّع للعادي»: writes the usual numbers in the boxes, then asks as any change.
    field(setting.form)?.querySelector('[data-setting-usual]')?.addEventListener('click', () => {
      if (saving || !loaded[name]) return;
      setting.fill(loaded[name].defaultValue);
      save(name, field(setting.form));
    });
    if (setting.reset) {
      field(setting.reset)?.addEventListener('click', () => {
        setting.fill(loaded[name].defaultValue);
        say(field(setting.form), 'رجعت الأرقام العادية بالخانات. اكبس «حفظ» ليمشوا.');
      });
    }
  }
  document.addEventListener('admin:page-open', (event) => {
    if (Object.hasOwn(SETTINGS, event.detail?.page)) load(event.detail.page);
  });
}());
