// Screen content for the «واضح وكبير + هوية سويفورا» boards. Built by build.js.
const P = {
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5.5A8 8 0 1 1 21 12z"/>',
  cam: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
  box: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14.5a7 7 0 0 1 4 6.5"/>',
  truck: '<path d="M1 6h13v10H1z"/><path d="M14 9h4l3 3v4h-7"/><circle cx="5.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>',
  shop: '<path d="M3 9l1-5h16l1 5"/><path d="M4 9v11h16V9"/>',
  star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M16 12h2"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  idea: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 15h10l1-15"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  chev: '<path d="M15 18l-6-6 6-6"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  bread: '<path d="M4 11a4 4 0 0 1 2-7h12a4 4 0 0 1 2 7v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/>',
  pill: '<rect x="2" y="8" width="20" height="8" rx="4" transform="rotate(-35 12 12)"/><path d="M9.5 8.5l5 7"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 4 13c0-6 7-10 16-10 0 9-4 17-9 17z"/><path d="M4 20c4-6 8-9 12-11"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l3 12h11l2-8H6"/>',
  food: '<path d="M4 3v8a3 3 0 0 0 3 3v7"/><path d="M10 3v8"/><path d="M7 3v5"/><path d="M17 21V3c-2 0-4 2-4 6v5h4"/>',
  shirt: '<path d="M8 3l-5 4 3 3 2-1v12h8V9l2 1 3-3-5-4a4 4 0 0 1-8 0z"/>',
  sofa: '<path d="M4 12V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M2 12h20v6H2z"/><path d="M5 18v2M19 18v2"/>',
  meat: '<path d="M15 4a6 6 0 0 1 4 10l-6 6a4 4 0 0 1-6-6l6-6"/><circle cx="15" cy="9" r="1.5"/>',
};
const s = (k, c = 'currentColor', z = 24, w = 2) => `<svg width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="${w}" aria-hidden="true">${P[k]}</svg>`;
const back = (t, sub) => `<div class="top"><span class="back" aria-label="رجوع">→</span><div><div class="h2">${t}</div>${sub ? `<div class="mut">${sub}</div>` : ''}</div></div>`;
const row = (ic, t, sub, extra = '', icStyle = '') => `<div class="row"><div class="ic"${icStyle ? ` style="${icStyle}"` : ''}>${ic}</div><div style="flex:1"><div class="t18">${t}</div>${sub ? `<div class="mut">${sub}</div>` : ''}</div>${extra}</div>`;
const chev = s('chev', '#4A5B67', 22);
const field = (label, val, on = false, extra = '') => `<div class="fl"><label>${label}</label><div class="fi${on ? ' on' : ''}">${val}${extra}</div></div>`;
const dim = '<div style="position:absolute;inset:0;background:rgba(3,12,20,.55)"></div>';
const sheet = (inner, top) => `${dim}<div style="position:absolute;left:0;right:0;bottom:0;top:${top}px;background:#FDFDFD;border-radius:28px 28px 0 0;padding:12px 22px 0;display:flex;flex-direction:column;gap:14px"><div style="width:44px;height:5px;border-radius:3px;background:#D4DCE1;align-self:center"></div>${inner}</div>`;
const digits = (arr) => `<div style="display:flex;gap:10px;justify-content:center;direction:ltr">${arr.map(d => `<span style="width:62px;height:70px;border-radius:16px;border:${d ? '2px solid #00707A' : '1px solid #A9B6BE'};background:#FEFEFE;font-size:30px;font-weight:800;display:flex;align-items:center;justify-content:center;box-sizing:border-box">${d}</span>`).join('')}</div>`;
const logoHead = (small, big, right = '') => `<div class="sp"><div style="display:flex;align-items:center;gap:10px"><div class="logo">S</div><div><div style="font-size:13px;color:#4A5B67">${small}</div><div class="h2">${big}</div></div></div>${right}</div>`;

module.exports = [
// ───────────────────────── 1. الدخول والحساب
{
  file: 'Auth', title: 'الدخول والحساب',
  desc: 'تسجيل الدخول، إنشاء حساب، استعادة كلمة المرور، وقائمة «حسابي». نفس الخطوات الموجودة بالتطبيق، بس أوضح وأكبر.',
  phones: [
  { label: 'تسجيل الدخول', body: `<div class="in">
${logoHead('خدمة توصيل سريعة وموثوقة', 'سويفورا', '<span class="btn3 sm" style="height:44px;font-size:15px">English</span>')}
<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">
<div style="border:2px solid #00707A;background:#E3F2F3;border-radius:18px;padding:10px 6px;text-align:center"><div style="font-size:17px;font-weight:800;color:#00606A">زبون</div><div style="font-size:12px;color:#4A5B67">أحتاج توصيل</div></div>
<div class="cd" style="padding:10px 6px;text-align:center"><div style="font-size:17px;font-weight:800">سائق</div><div style="font-size:12px;color:#4A5B67">أقدم خدمة التوصيل</div></div>
<div class="cd" style="padding:10px 6px;text-align:center"><div style="font-size:17px;font-weight:800">متجر</div><div style="font-size:12px;color:#4A5B67">أستقبل الطلبات</div></div>
</div>
${field('البريد الإلكتروني', 'ahmad@example.com', true)}
${field('كلمة المرور', '<span style="flex:1;letter-spacing:4px">••••••••••</span>', false, '<span class="teal" style="font-size:15px;font-weight:700">إظهار</span>')}
<div class="teal" style="font-size:16px;font-weight:700">نسيت كلمة المرور؟</div>
<span class="btn">تسجيل الدخول</span>
<div class="sp" style="gap:12px"><span style="flex:1;height:1px;background:#D4DCE1"></span><span class="mut">أو</span><span style="flex:1;height:1px;background:#D4DCE1"></span></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><span class="btn3" style="height:54px">Google</span><span class="btn3" style="height:54px">Apple</span></div>
<div style="text-align:center;font-size:16px">ليس لديك حساب؟ <span class="teal" style="font-weight:800">إنشاء حساب</span></div>
<div class="mut" style="text-align:center">التواصل مع الدعم • سياسة الخصوصية • شروط الاستخدام</div>
</div>` },
  { label: 'إنشاء حساب', body: `<div class="in">
${back('إنشاء حساب جديد')}
<div class="seg"><span class="on">زبون</span><span>سائق</span><span>متجر</span></div>
${field('الاسم الكامل', 'أحمد خليل', true)}
${field('رقم الهاتف', '<span style="direction:ltr">05XXXXXXXX</span>')}
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">${field('المحافظة', '<span style="flex:1">رام الله والبيرة</span>' + s('chev', '#4A5B67', 18))}${field('المدينة / القرية', '<span style="flex:1">البيرة</span>' + s('chev', '#4A5B67', 18))}</div>
${field('كلمة المرور', '<span style="flex:1;letter-spacing:4px">••••••••••••</span>', false, '<span class="teal" style="font-size:15px;font-weight:700">إظهار</span>')}
${field('تأكيد كلمة المرور', '<span style="letter-spacing:4px">••••••••••••</span>')}
<span class="btn">إنشاء حساب</span>
<div style="text-align:center;font-size:16px">لديك حساب بالفعل؟ <span class="teal" style="font-weight:800">تسجيل الدخول</span></div>
</div>` },
  { label: 'استعادة كلمة المرور', body: `<div class="in">
${back('استعادة كلمة المرور')}
<div class="okbox"><div class="ok" style="font-size:17px">إذا الحساب موجود، وصلك رمز على بريدك</div><div class="mut" style="margin-top:4px">ahmad@example.com</div></div>
${field('رمز الاستعادة (8 أرقام)', '<span style="direction:ltr;letter-spacing:6px;font-weight:800;color:#0B1C29">4829 1736</span>', true)}
${field('كلمة المرور الجديدة', '<span style="flex:1;letter-spacing:4px">••••••••••••••</span>', false, '<span class="teal" style="font-size:15px;font-weight:700">إظهار</span>')}
<div class="mut" style="margin-top:-6px">12 حرف على الأقل</div>
${field('تأكيد كلمة المرور', '<span style="letter-spacing:4px">••••••••••••••</span>')}
<span class="btn">تغيير كلمة المرور</span>
<div class="teal" style="text-align:center;font-size:16px;font-weight:700">استخدام بريد إلكتروني آخر</div>
</div>` },
  { label: 'قائمة «حسابي»', body: `<div class="in" style="opacity:.6">${logoHead('سويفورا', 'أهلاً أحمد')}</div>
${sheet(`<div class="sp" style="padding-bottom:6px;border-bottom:1px solid #E4EAED"><div style="display:flex;align-items:center;gap:12px"><div class="ic" style="border-radius:50%">أ</div><div><div class="h2">أحمد خليل ${s('check', '#00606A', 18, 3)}</div><div class="mut">زبون • البيرة</div></div></div></div>
<div style="display:flex;flex-direction:column">
${row(s('user'), 'الملف الشخصي', '', chev)}
${row(s('idea'), 'اقتراحات وملاحظات', '', chev)}
${row(s('gear'), 'الإعدادات', 'اللغة والمظهر', chev)}
${row(s('lock'), 'سياسة الخصوصية', '', chev)}
${row(s('doc'), 'شروط الاستخدام', '', chev)}
${row(s('trash', '#B3261E'), '<span style="color:#B3261E">حذف الحساب</span>', '', chev, 'background:#FCE8E6')}
</div>
<span class="btn3" style="color:#B3261E;border-color:#B3261E;gap:8px">${s('out', '#B3261E', 22)}تسجيل الخروج</span>`, 150)}` },
  ],
},
// ───────────────────────── 2. الزبون: الطلب
{
  file: 'CustOrder', title: 'الزبون: الطلب والمتابعة',
  desc: 'إنشاء طلب، عروض أسعار السائقين، طلباتي مع رمز الاستلام، ومحادثة السائق.',
  phones: [
  { label: 'إنشاء طلب جديد', body: `<div class="in" style="gap:12px">
${back('إنشاء طلب جديد')}
<div class="t18">ماذا تريد أن نوصل لك؟</div>
<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">
<div style="border:2px solid #00707A;background:#E3F2F3;border-radius:18px;padding:12px 4px;text-align:center;color:#00606A">${s('box', '#00606A', 28)}<div style="font-size:15px;font-weight:800;margin-top:4px">طلب منتج</div></div>
<div class="cd" style="padding:12px 4px;text-align:center">${s('people', '#4A5B67', 28)}<div style="font-size:15px;font-weight:700;margin-top:4px">توصيل أشخاص</div></div>
<div class="cd" style="padding:12px 4px;text-align:center">${s('truck', '#4A5B67', 28)}<div style="font-size:15px;font-weight:700;margin-top:4px">نقل بضاعة</div></div>
</div>
<div class="fl"><label>المنتج المطلوب</label><div class="fi on" style="height:84px;align-items:flex-start;padding-top:12px;color:#0B1C29">2 كيلو بندورة وربطة خبز من أقرب سوبرماركت</div><div class="mut">كلما كان الوصف أوضح، كانت عروض السائقين أدق</div></div>
${field('موقع التوصيل', 'البيرة، حي الجنان، قرب المسجد')}
<div class="cd" style="padding:10px 14px;display:flex;align-items:center;gap:10px">${s('pin', '#00606A')}<span style="flex:1;font-size:16px;font-weight:700">حدّد موقعي على الخريطة</span>${chev}</div>
${field('رقم الهاتف للتواصل', '<span style="direction:ltr">0599 123 456</span>')}
<div class="sp"><span class="t17">الطلب من محافظة أخرى</span><span class="sw off"></span></div>
<span class="btn">إرسال الطلب</span>
</div>` },
  { label: 'عروض الأسعار', body: `<div class="in">
${back('عروض الأسعار', 'طلب #4821 • طلب منتج')}
<div class="hero sp"><div><div class="t17" style="font-weight:700">2 كيلو بندورة وربطة خبز</div><div class="mut">قيد انتظار عروض السائقين</div></div><span class="chip">3 عروض</span></div>
<div class="cd p16 col">
<div class="sp"><div style="display:flex;gap:12px;align-items:center"><div class="ic" style="border-radius:50%">م</div><div><div class="t18">محمد</div><div class="mut">★ 4.9 • 120 تقييم</div></div></div><div style="text-align:left"><div class="gold" style="font-size:24px">20 ₪</div><div style="font-size:13px;color:#4A5B67">19 للسائق + 1 تأمين</div></div></div>
<div class="mut">15 دقيقة • ينتهي خلال 4:20</div>
<span class="btn" style="height:52px">قبول</span>
</div>
<div class="cd p16 col">
<div class="sp"><div style="display:flex;gap:12px;align-items:center"><div class="ic" style="border-radius:50%">ع</div><div><div class="t18">علي</div><div class="mut">★ 4.7 • 64 تقييم</div></div></div><div style="text-align:left"><div class="gold" style="font-size:24px">18 ₪</div><div style="font-size:13px;color:#4A5B67">17 للسائق + 1 تأمين</div></div></div>
<div class="mut">25 دقيقة • ينتهي خلال 7:05</div>
<span class="btn" style="height:52px">قبول</span>
</div>
<div class="cd p16 sp"><div style="display:flex;gap:12px;align-items:center"><div class="ic" style="border-radius:50%">س</div><div><div class="t18">سامي <span class="chipt">خارج منطقتك</span></div><div class="mut">20 دقيقة</div></div></div><div class="gold" style="font-size:22px">22 ₪</div></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><span class="btn3" style="font-size:15px">إعادة إرسال للسائقين</span><span class="btn3" style="color:#B3261E;border-color:#B3261E">إلغاء الطلب</span></div>
</div>` },
  { label: 'طلباتي', nav: ['customer', 1], body: `<div class="in">
<div class="h1">طلباتي</div>
<div class="seg"><span class="on">الكل</span><span>جارية</span><span>مكتملة</span><span>لم تتم</span></div>
<div class="cd p16 col">
<div class="sp"><span class="t18">طلب #4821</span><span class="chipt">جاري العمل على الطلب</span></div>
<div class="mut">طلب منتج • السائق محمد • <span class="gold">20 ₪</span></div>
<div><div style="height:8px;border-radius:4px;background:#EFF4F6"><div style="width:48%;height:8px;border-radius:4px;background:#00707A"></div></div><div class="mut" style="margin-top:6px">مضى: 12 من 25 دقيقة</div></div>
<div class="goldbox col" style="gap:8px"><div class="sp"><span style="font-size:16px;font-weight:800">رمز الاستلام</span><span class="mut">أعطيه للسائق لما يوصل</span></div><div style="direction:ltr;text-align:center;font-size:34px;font-weight:800;letter-spacing:14px">4729</div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><span class="btn2 sm" style="width:auto;height:44px">نسخ الرمز</span><span class="btn2 sm" style="width:auto;height:44px">إرسال الرمز</span></div></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><span class="btn sm" style="width:auto">محادثة السائق</span><span class="btn2 sm" style="width:auto">تتبع السائق</span></div>
</div>
<div class="cd p16 col">
<div class="sp"><span class="t18">طلب #4790</span><span class="chipok">تم انجاز الطلب</span></div>
<div class="mut">توصيل أشخاص • <span class="gold">15 ₪</span> • تقييمك: 5 من 5</div>
<span class="btn2 sm" style="width:auto">اطلب مرة ثانية</span>
</div>
</div>` },
  { label: 'محادثة السائق', body: `<div class="in">
<div class="sp" style="padding-bottom:12px;border-bottom:1px solid #E4EAED"><div class="top"><span class="back">→</span><div class="ic" style="border-radius:50%">م</div><div><div class="t18">محمد</div><div class="mut">طلب #4821</div></div></div><span class="btn2 sm" style="width:48px;padding:0">${s('phone', 'currentColor', 20)}</span></div>
<div class="mut" style="text-align:center;font-size:13px">الاتفاق بالمحادثة ما بيغيّر السعر</div>
<div class="col" style="gap:10px">
<div class="bub them">البندورة الكبيرة خلصت، بجيبلك الوسط؟</div>
<div class="bub me">أي بديل مناسب لا مشكلة</div>
<div class="bub them">وصلت، أنا عند الباب</div>
</div>
</div>
<div style="position:absolute;left:0;right:0;bottom:0;padding:12px 16px 24px;background:#FCFCFC;border-top:1px solid #D4DCE1;display:flex;flex-direction:column;gap:10px">
<div style="display:flex;gap:8px;overflow:hidden"><span class="chipt" style="font-size:14px;padding:8px 12px;white-space:nowrap">أنا قادم الآن</span><span class="chipt" style="font-size:14px;padding:8px 12px;white-space:nowrap">انتظرني دقيقة</span><span class="chipt" style="font-size:14px;padding:8px 12px;white-space:nowrap">تمام، شكراً لك</span></div>
<div style="display:flex;gap:8px;align-items:center"><span class="back" style="width:52px;height:52px">${s('cam', '#4A5B67', 22)}</span><div class="fi" style="flex:1;height:52px">اكتب رسالة</div><span class="btn" style="width:52px;height:52px;padding:0">${s('send', 'currentColor', 22)}</span></div>
</div>` },
  ],
},
// ───────────────────────── 3. الزبون: التسوّق
{
  file: 'CustShop', title: 'الزبون: التسوّق من المتاجر',
  desc: 'الأقسام، صفحة المتجر، كتابة الطلب للمتجر، والموافقة على السعر. نفس طريقة التطبيق: الزبون بيكتب، المتجر بيسعّر، الزبون بيوافق.',
  phones: [
  { label: 'تسوّق • الأقسام', nav: ['customer', 0], body: `<div class="in">
${back('تسوّق')}
<div class="fi" style="height:56px">${s('grid', '#4A5B67', 20)}ماذا تريد أن تشتري اليوم؟</div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">
${[['food', 'مطاعم'], ['bread', 'مخابز وحلويات'], ['cart', 'سوبرماركت'], ['pill', 'صيدليات'], ['leaf', 'خضار وفواكه'], ['meat', 'ملاحم'], ['shirt', 'ألبسة'], ['sofa', 'أدوات منزلية']].map(([i, t]) => `<div class="cd" style="height:96px;padding:14px;display:flex;flex-direction:column;justify-content:space-between;box-sizing:border-box"><span class="ic" style="width:40px;height:40px">${s(i, '#00606A', 22)}</span><span class="t18">${t}</span></div>`).join('')}
</div>
</div>` },
  { label: 'صفحة المتجر', body: `<div class="in">
${back('مخبز الياسمين')}
<div class="cd p16" style="display:flex;gap:14px;align-items:center"><div class="ic" style="width:68px;height:68px;border-radius:20px">${s('bread', '#00606A', 34)}</div><div class="col" style="gap:4px"><div class="h2">مخبز الياسمين ${s('check', '#00606A', 18, 3)}</div><div class="mut">مخابز وحلويات • ★ 4.8 (86 تقييم)</div><span class="chipok" style="align-self:flex-start">مفتوح الآن</span></div></div>
<div class="cd" style="padding:0 16px">
${row(s('pin', '#00606A'), 'موقع المتجر', 'البيرة، شارع القدس', '<span class="teal" style="font-size:15px;font-weight:800">الخريطة</span>')}
${row(s('clock', '#00606A'), 'ساعات الدوام', 'اليوم: 7:00 ص – 10:00 م', chev)}
</div>
<div class="hero col"><div class="t18">كيف بيشتغل؟</div>
<div class="mut" style="color:#0B1C29;line-height:1.9">١. بتكتب شو بدك من المتجر<br>٢. المتجر بيحدّد السعر وإنت بتوافق<br>٣. المتجر بيحضّر، وسائق بيوصّله إلك</div></div>
<span class="btn" style="height:64px;font-size:20px">اطلب من المتجر</span>
</div>` },
  { label: 'طلب من المتجر', body: `<div class="in">
${back('طلب من المتجر', 'مخبز الياسمين')}
<div class="fl"><label>ماذا تريد من المتجر؟</label><div class="fi on" style="height:110px;align-items:flex-start;padding-top:12px;color:#0B1C29;line-height:1.6">2 كعك بالسمسم<br>صينية معمول وسط</div></div>
${field('موقع التوصيل', 'البيرة، حي الجنان، قرب المسجد')}
<div class="cd" style="padding:10px 14px;display:flex;align-items:center;gap:10px">${s('pin', '#00606A')}<span style="flex:1;font-size:16px;font-weight:700">تعديل الموقع على الخريطة</span>${chev}</div>
<div class="mut">أماكن سابقة: <span class="chipt">البيت</span> <span class="chipt">الشغل</span></div>
${field('رقم الهاتف للتواصل', '<span style="direction:ltr">0599 123 456</span>')}
<div class="goldbox mut" style="color:#0B1C29">المتجر رح يحدّد السعر، وما بيبدأ إلا بعد ما توافق.</div>
<span class="btn">أرسل الطلب للمتجر</span>
</div>` },
  { label: 'الموافقة على السعر', body: `<div class="in">
${back('طلبك من المتجر', 'مخبز الياسمين • #5120')}
<div class="goldbox"><div class="gold" style="font-size:16px">المتجر حدّد السعر</div><div class="h2" style="margin-top:2px">الموافقة على السعر؟</div><div class="mut" style="margin-top:2px">باقي لك للموافقة على السعر: 9:40</div></div>
<div class="cd" style="padding:0 16px">
<div class="row sp"><span class="t17">ثمن البضاعة</span><span class="t18">45 ₪</span></div>
<div class="row sp"><span class="t17">تأمين</span><span class="t18">1 ₪</span></div>
<div class="row sp"><span class="t18">المجموع</span><span class="gold" style="font-size:24px">46 ₪</span></div>
</div>
<div class="mut">سعر التوصيل منفصل: بيوصلك من عروض السائقين بعد التحضير.</div>
<span class="btn" style="height:64px;font-size:20px">موافق، ابدأ التحضير</span>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><span class="btn2">محادثة المتجر</span><span class="btn3" style="color:#B3261E;border-color:#B3261E">إلغاء الطلب</span></div>
<div class="cd p16"><div class="t17" style="font-weight:700">طلبك</div><div class="mut" style="line-height:1.7">2 كعك بالسمسم • صينية معمول وسط</div></div>
</div>` },
  ],
},
// ───────────────────────── 4. السائق: الطلبات
{
  file: 'DrvOrders', title: 'السائق: الطلبات والتوصيل',
  desc: 'الطلبات الجديدة، تقديم عرض سعر، التوصيل النشط، وتأكيد التسليم برمز الاستلام. أزرار عريضة لأن السائق غالباً ماشي أو بالسيارة.',
  phones: [
  { label: 'طلبات جديدة', nav: ['driver', 1], body: `<div class="in">
<div class="sp"><div class="h1">طلبات جديدة</div><span class="chipt">2</span></div>
<div class="seg"><span class="on">جديدة</span><span>عروضي</span><span>توصيل نشط</span></div>
<div class="cd p16 col" style="border:2px solid #00707A">
<div class="sp"><span class="t18">طلب منتج</span><span class="chip">جديد</span></div>
<div class="t17">2 كيلو بندورة وربطة خبز من أقرب سوبرماركت</div>
<div class="mut">${s('pin', '#4A5B67', 16)} البيرة، حي الجنان • 2.4 كم</div>
<div class="mut">الزبون: أعجب به 12 سائق</div>
<span class="btn">قدّم عرض سعر</span>
</div>
<div class="cd p16 col">
<div class="sp"><span class="t18">نقل بضاعة</span><span class="mut">قبل 3 دقائق</span></div>
<div class="t17">غسالة من رام الله للبيرة، الطابق الثاني</div>
<div class="mut">${s('pin', '#4A5B67', 16)} رام الله، الماصيون • 3.1 كم • زبون جديد</div>
<span class="btn2">قدّم عرض سعر</span>
</div>
</div>` },
  { label: 'تقديم عرض سعر', body: `<div class="in">
${back('تقديم عرض سعر')}
<div class="cd p16 col" style="gap:6px"><div class="mut">الطلب الذي تسعّره</div><div class="t18">طلب منتج • 2 كيلو بندورة وربطة خبز</div><div class="mut">البيرة، حي الجنان • 2.4 كم</div></div>
<div class="t18">سعر التوصيل (شيكل)</div>
<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px">${['9', '12', '15', '20'].map(v => `<span style="height:52px;border-radius:14px;${v === '15' ? 'background:#00707A;color:#FFFFFF;font-weight:800' : 'border:1px solid #A9B6BE;color:#0B1C29'};display:flex;align-items:center;justify-content:center;font-size:18px;box-sizing:border-box">${v} ₪</span>`).join('')}</div>
<div class="fi on" style="font-size:22px;font-weight:800;color:#0B1C29">15</div>
<div class="mut" style="margin-top:-6px">أقل سعر مسموح: 9 ₪</div>
<div class="t18">الوقت المطلوب</div>
<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px">${['5', '10', '15', '20'].map(v => `<span style="height:52px;border-radius:14px;${v === '15' ? 'background:#00707A;color:#FFFFFF;font-weight:800' : 'border:1px solid #A9B6BE;color:#0B1C29'};display:flex;align-items:center;justify-content:center;font-size:17px;box-sizing:border-box">${v} د</span>`).join('')}</div>
<div class="teal" style="font-size:16px;font-weight:700">وقت مخصص (دقائق)</div>
<span class="btn" style="height:64px;font-size:20px">إرسال العرض</span>
</div>` },
  { label: 'التوصيل النشط', nav: ['driver', 1], body: `<div class="in">
<div class="h1">طلباتي النشطة</div>
<div class="cd p16 col">
<div class="sp"><span class="t18">طلبية من متجر #5118</span><span class="chipt">جاري التوصيل</span></div>
<div class="row" style="padding:8px 0"><div class="ic" style="width:40px;height:40px">${s('shop', '#00606A', 20)}</div><div><div class="mut">من</div><div class="t17" style="font-weight:700">مخبز الياسمين، البيرة</div></div></div>
<div class="row" style="padding:8px 0"><div class="ic" style="width:40px;height:40px">${s('pin', '#00606A', 20)}</div><div><div class="mut">إلى</div><div class="t17" style="font-weight:700">خالد • حي الجنان، البيرة</div></div></div>
<div class="goldbox"><div class="sp"><span style="font-size:16px;font-weight:800">اقبض من الزبون</span><span class="gold" style="font-size:26px">66 ₪</span></div><div class="mut" style="margin-top:4px">لك 20 ₪ • للمتجر 45 ₪ • تأمين 1 ₪</div></div>
<span class="btn" style="height:64px;font-size:20px">${s('check', 'currentColor', 22, 3)}تأكيد التسليم</span>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><span class="btn2 sm" style="width:auto">محادثة الزبون</span><span class="btn3 sm">مشكلة في التوصيل</span></div>
</div>
</div>` },
  { label: 'تأكيد التسليم برمز', body: `<div class="in" style="opacity:.6"><div class="h1">طلباتي النشطة</div></div>
${sheet(`<div class="h2" style="text-align:center">تأكيد التسليم</div>
<div class="mut" style="text-align:center;font-size:17px">اطلب من الزبون رمز الاستلام (4 أرقام)</div>
${digits(['4', '7', '', ''])}
<span class="btn" style="height:64px;font-size:20px">تم التسليم</span>
<div class="cd p16 col" style="gap:6px"><div class="t17" style="font-weight:700">الزبون ما معه الرمز؟</div><div class="teal" style="font-size:16px;font-weight:800">اطلب التأكيد من الزبون</div></div>
<span class="btn3">رجوع</span>`, 300)}` },
  ],
},
// ───────────────────────── 5. السائق: الأرباح والعمولة
{
  file: 'DrvMoney', title: 'السائق: الأرباح والعمولة',
  desc: 'الأرباح، سجل الأرباح، دفع عمولة المنصة، وخطة العمولة. الأرقام المهمة كبيرة وواضحة، والمستحق بالذهبي.',
  phones: [
  { label: 'الأرباح والعمولة', nav: ['driver', 2], body: `<div class="in">
<div class="h1">الأرباح والعمولة</div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
<div class="cd p16"><div class="mut">أرباحك هذا اليوم</div><div style="font-size:28px;font-weight:800">85 ₪</div><div class="mut">5 طلبات</div></div>
<div class="cd p16"><div class="mut">أرباحك هذا الشهر</div><div style="font-size:28px;font-weight:800">1,920 ₪</div><div class="mut">104 طلب</div></div>
</div>
<div class="goldbox col"><div class="sp"><span style="font-size:16px;font-weight:800">عمولة المنصة (مستحقة الدفع)</span><span class="gold" style="font-size:26px">12 ₪</span></div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><span class="btn sm" style="width:auto">ادفع الآن</span><span class="btn2 sm" style="width:auto">فواتيري</span></div></div>
<div class="cd" style="padding:0 16px">${row(s('clock', '#00606A'), 'سجل الأرباح', 'آخر 12 شهر', chev)}</div>
<div class="t18" style="margin-top:4px">إعدادات العمل</div>
<div class="cd" style="padding:0 16px">
${row(s('pin', '#00606A'), 'الطلبات من كل المحافظة', 'مش بس القريبة منك', '<span class="sw"></span>')}
${row(s('truck', '#00606A'), 'الطلبات بمحافظات أخرى', 'لما أكون متواجد فيها', '<span class="sw off"></span>')}
</div>
</div>` },
  { label: 'سجل الأرباح', body: `<div class="in">
${back('سجل الأرباح')}
<div class="cd p16 col" style="border:2px solid #00707A"><div class="sp"><span class="t18">كانون الأول 2026</span><span class="chipt">هذا الشهر</span></div>
<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));text-align:center"><div><div style="font-size:22px;font-weight:800">104</div><div class="mut">الطلبات</div></div><div><div style="font-size:22px;font-weight:800">1,920 ₪</div><div class="mut">أرباحك</div></div><div><div class="gold" style="font-size:22px">96 ₪</div><div class="mut">العمولة</div></div></div></div>
<div class="cd" style="padding:0 16px">
${[['تشرين الثاني 2026', '131 طلب', '2,410 ₪'], ['تشرين الأول 2026', '118 طلب', '2,150 ₪'], ['أيلول 2026', '97 طلب', '1,780 ₪'], ['آب 2026', '88 طلب', '1,610 ₪'], ['تموز 2026', '76 طلب', '1,390 ₪']].map(([m, n, v]) => `<div class="row"><div style="flex:1"><div class="t18">${m}</div><div class="mut">${n}</div></div><span class="t18">${v}</span>${chev}</div>`).join('')}
</div>
</div>` },
  { label: 'دفع عمولة المنصة', body: `<div class="in">
${back('دفع عمولة المنصة')}
<div class="goldbox" style="text-align:center"><div class="mut" style="color:#0B1C29">المبلغ المستحق</div><div class="gold" style="font-size:44px">12 ₪</div></div>
<div class="cd p16 col"><div class="t18">طريقة الدفع</div><div class="mut" style="color:#0B1C29;font-size:16px">تواصل مع فريق المبيعات على واتساب وادفع، وبيعطوك رمز تأكيد.</div><span class="btn2">${s('copy', 'currentColor', 20)}نسخ رقم واتساب</span></div>
<div class="cd p16 col"><div class="t18">تأكيد الدفع</div>
${field('رمز تأكيد الدفع (8 أرقام)', '<span style="direction:ltr;letter-spacing:6px;font-weight:800;color:#0B1C29">____ ____</span>', true)}
<div class="mut">باقي لك 5 محاولات</div>
<span class="btn">تأكيد الدفع</span></div>
<div class="teal" style="text-align:center;font-size:16px;font-weight:800">فواتيري</div>
</div>` },
  { label: 'خطة العمولة', body: `<div class="in">
${back('خطة العمولة')}
<div class="okbox"><div class="ok">خطتك الحالية</div><div class="h2" style="margin-top:2px">عمولة على كل طلب ناجح</div></div>
<div class="t18">اختار الخطة اللي بتناسبك</div>
<div class="cd p16" style="display:flex;gap:14px;border:2px solid #00707A"><span style="width:26px;height:26px;border-radius:50%;border:8px solid #00707A;box-sizing:border-box;flex-shrink:0"></span><div><div class="t18">عمولة على كل طلب ناجح</div><div class="mut">نسبة أو مبلغ من كل طلب + ضريبة. ما بتدفع إشي إذا ما اشتغلت.</div></div></div>
<div class="cd p16" style="display:flex;gap:14px"><span style="width:26px;height:26px;border-radius:50%;border:2px solid #A9B6BE;box-sizing:border-box;flex-shrink:0"></span><div><div class="t18">اشتراك شهري ثابت</div><div class="mut">مبلغ ثابت كل دورة، مهما كان عدد طلباتك.</div></div></div>
<div class="goldbox mut" style="color:#0B1C29">الخطة الجديدة بتبدأ بأول الدورة الجاية. لازم تكون دافع المستحقات قبل التغيير.</div>
<span class="btn">تغيير الخطة</span>
</div>` },
  ],
},
// ───────────────────────── 6. المتجر
{
  file: 'Store', title: 'المتجر',
  desc: 'رئيسية المتجر، كتابة السعر، تسليم الطلب للسائق برمز التسليم، وساعات الدوام (بنظام 12 ساعة).',
  phones: [
  { label: 'رئيسية المتجر', nav: ['store', 0], body: `<div class="in">
${logoHead('سويفورا • متجر', 'مخبز الياسمين')}
<div class="okbox sp"><div><div class="ok" style="font-size:18px">المتجر مفتوح للطلبات</div><div class="mut">الزبائن بيقدروا يطلبوا هلأ</div></div><span class="sw"></span></div>
<div class="goldbox sp"><span style="font-size:17px;font-weight:800">طلبات جديدة بانتظارك: 3</span><span class="btn sm" style="height:44px">افتح</span></div>
<div class="cd" style="display:flex">
<div style="flex:1;padding:12px 4px;text-align:center;border-left:1px solid #D4DCE1"><div style="font-size:26px;font-weight:800;color:#00606A">3</div><div class="mut">جديدة</div></div>
<div style="flex:1;padding:12px 4px;text-align:center;border-left:1px solid #D4DCE1"><div style="font-size:26px;font-weight:800">2</div><div class="mut">قيد التحضير</div></div>
<div style="flex:1;padding:12px 4px;text-align:center"><div style="font-size:26px;font-weight:800">1</div><div class="mut">مع السائق</div></div>
</div>
<div class="cd" style="padding:0 16px">
${row(s('star', '#8A5410'), 'تقييم متجري', '★ 4.8 • 86 تقييم', chev, 'background:#FBF0DC')}
${row(s('wallet', '#00606A'), 'حسابي مع المنصة', '<span class="gold">عليك 35 ₪</span>', chev)}
${row(s('clock', '#00606A'), 'الطلبات السابقة', '', chev)}
${row(s('shop', '#00606A'), 'معلومات المتجر', 'الهاتف والموقع وكلمة المرور', chev)}
</div>
</div>` },
  { label: 'قبول وكتابة السعر', body: `<div class="in" style="opacity:.6"><div class="h1">طلبات المتجر</div></div>
${sheet(`<div class="h2">قبول وكتابة السعر</div>
<div class="cd p16 col" style="gap:6px"><div class="sp"><span class="t18">سارة</span><span class="mut">#5120</span></div><div class="t17" style="line-height:1.7">2 × كعك بالسمسم<br>1 × صينية معمول وسط</div><div class="mut">باقي لك للرد على الطلب: 8:15</div></div>
${field('ثمن البضاعة (شيكل)', '<span style="font-size:24px;font-weight:800;color:#0B1C29">45</span>', true)}
<div class="mut" style="margin-top:-6px">الزبون لازم يوافق على السعر قبل ما تبدأ التحضير</div>
<span class="btn" style="height:64px;font-size:20px">إرسال السعر للزبون</span>
<span class="btn3">إلغاء</span>`, 250)}` },
  { label: 'تسليم الطلب للسائق', nav: ['store', 1], body: `<div class="in">
<div class="h1">طلبات المتجر</div>
<div class="seg"><span>جديدة</span><span>التحضير</span><span class="on">مع السائق</span><span>السابقة</span></div>
<div class="cd p16 col">
<div class="sp"><span class="t18">خالد #5118</span><span class="chipt">السائق في الطريق إليك</span></div>
<div class="mut">2 × كعك بالسمسم • <span class="gold">45 ₪</span></div>
<div class="hero" style="text-align:center"><div class="t17" style="font-weight:700">رمز التسليم</div><div style="direction:ltr;font-size:40px;font-weight:800;letter-spacing:16px;margin:4px 0">3815</div><div class="mut">أعطيه للسائق لما يستلم الطلبية منك</div></div>
<div class="row" style="border-bottom:none;padding:4px 0"><div class="ic" style="border-radius:50%">م</div><div style="flex:1"><div class="t18">السائق محمد</div><div class="mut">★ 4.9</div></div><span class="btn2 sm" style="width:auto">${s('phone', 'currentColor', 18)}اتصل</span></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><span class="btn2 sm" style="width:auto">محادثة الزبون</span><span class="btn3 sm">إبلاغ</span></div>
</div>
</div>` },
  { label: 'ساعات الدوام', body: `<div class="in" style="gap:10px">
${back('ساعات الدوام')}
<div class="cd" style="padding:0 16px">
${[['السبت', '7:00 ص – 10:00 م'], ['الأحد', '7:00 ص – 10:00 م'], ['الاثنين', '7:00 ص – 10:00 م'], ['الثلاثاء', '7:00 ص – 10:00 م'], ['الأربعاء', '7:00 ص – 10:00 م'], ['الخميس', '7:00 ص – 12:00 ص'], ['الجمعة', '']].map(([d, h]) => `<div class="row" style="padding:12px 0"><div style="flex:1"><div class="t18">${d}</div><div class="mut"${h ? '' : ' style="color:#B3261E"'}>${h || 'مغلق'}</div></div>${h ? '<span class="teal" style="font-size:15px;font-weight:800">تعديل</span>' : ''}<span class="sw${h ? '' : ' off'}"></span></div>`).join('')}
</div>
<span class="btn2" style="height:52px">نسخ لكل الأيام</span>
<span class="btn">حفظ ساعات الدوام</span>
</div>` },
  ],
},
// ───────────────────────── 7. مشترك
{
  file: 'Shared', title: 'شاشات مشتركة',
  desc: 'الإشعارات، الملف الشخصي، محفظة التأمين، وحسابي مع المنصة (للمتجر).',
  phones: [
  { label: 'الإشعارات', nav: ['customer', 2], body: `<div class="in">
<div class="sp"><div class="h1">الإشعارات</div><span class="teal" style="font-size:15px;font-weight:800">تحديد الكل كمقروء</span></div>
<div class="cd" style="padding:0 16px">
${[['tag', 'وصلك عرض سعر جديد', 'محمد قدّم 20 ₪ على طلب #4821', 'قبل دقيقتين', 1, 0], ['truck', 'السائق بالطريق إليك', 'طلب #4821', 'قبل 10 دقائق', 1, 0], ['shop', 'المتجر حدّد السعر', 'مخبز الياسمين: 45 ₪', 'قبل ساعة', 0, 0], ['doc', 'تحديث على شروط الاستخدام', 'اقرأ التغييرات', 'أمس', 0, 1], ['check', 'تم انجاز الطلب', 'طلب #4790 • قيّم السائق', 'أمس', 0, 0]].map(([i, t, sub, time, unread, pinned]) => `<div class="row" style="align-items:flex-start"><div class="ic"${unread ? ' style="background:#E3F2F3"' : ''}>${s(i === 'tag' ? 'wallet' : i, unread ? '#00606A' : '#4A5B67')}</div><div style="flex:1"><div class="t18"${unread ? '' : ' style="font-weight:400"'}>${t} ${pinned ? '<span class="chip">مثبت</span>' : ''}</div><div class="mut">${sub}</div><div style="font-size:13px;color:#4A5B67;margin-top:2px">${time}</div></div>${unread ? '<span style="width:12px;height:12px;border-radius:50%;background:#00707A;margin-top:8px" aria-label="غير مقروء"></span>' : ''}</div>`).join('')}
</div>
</div>` },
  { label: 'الملف الشخصي', body: `<div class="in" style="gap:12px">
${back('الملف الشخصي')}
<div class="cd" style="padding:0 16px">${row(s('wallet', '#8A5410'), 'محفظة التأمين', '<span class="ok">رصيد لك 3 ₪</span>', chev, 'background:#FBF0DC')}</div>
${field('الاسم', 'أحمد خليل')}
${field('البريد الإلكتروني', 'ahmad@example.com')}
<div class="cd p16 col"><div class="t18">أرقام الهاتف</div><div class="sp"><span style="direction:ltr;font-size:17px">0599 123 456</span><span class="chipt">الرقم الأساسي</span></div><div class="teal" style="font-size:16px;font-weight:800">+ إضافة رقم هاتف</div></div>
${field('المحافظة والقرية / المدينة', '<span style="flex:1">رام الله والبيرة • البيرة</span>' + s('chev', '#4A5B67', 18))}
<span class="btn">حفظ</span>
<span class="btn2" style="height:52px">${s('lock', 'currentColor', 20)}تغيير كلمة المرور</span>
</div>` },
  { label: 'محفظة التأمين', body: `<div class="in">
${back('محفظة التأمين')}
<div class="okbox" style="text-align:center"><div class="ok">رصيد لك</div><div style="font-size:44px;font-weight:800">3 ₪</div><div class="mut" style="color:#0B1C29">مع كل طلب بندفع 1 ₪ تأمين. إذا ما وصلك طلبك بترجعلك مصاريفك من هون.</div></div>
<div class="t18">الحركات</div>
<div class="cd" style="padding:0 16px">
${[['طلب #4821', 'بانتظار التسليم', '+1 ₪', 'gold'], ['طلب #4790', 'اليوم', '+1 ₪', 'ok'], ['طلب #4755', 'أمس', '+1 ₪', 'ok'], ['طلب #4730', 'أُلغي', '0 ₪', 'mut']].map(([t, sub, v, c]) => `<div class="row"><div style="flex:1"><div class="t18">${t}</div><div class="mut">${sub}</div></div><span class="${c}" style="font-size:18px;font-weight:800;direction:ltr">${v}</span></div>`).join('')}
</div>
</div>` },
  { label: 'حسابي مع المنصة (متجر)', body: `<div class="in">
${back('حسابي مع المنصة')}
<div class="goldbox"><div class="sp"><span style="font-size:17px;font-weight:800">عليك الآن</span><span class="gold" style="font-size:32px">35 ₪</span></div><div class="mut" style="color:#0B1C29">نسبة من كل طلب • نهاية الدورة: 31 كانون الأول</div></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><span class="btn2" style="height:52px">${s('copy', 'currentColor', 18)}رقم واتساب</span><span class="btn" style="height:52px">تأكيد الدفع</span></div>
<div class="sp"><span class="t18">الحركات</span><span class="teal" style="font-size:15px;font-weight:800">فواتيري</span></div>
<div class="cd" style="padding:0 16px">
${[['عمولة طلب #5118', 'اليوم', '+4.5 ₪'], ['عمولة طلب #5102', 'أمس', '+3 ₪'], ['دفعة', '10 كانون الأول', '−40 ₪'], ['تعديل من الإدارة', '8 كانون الأول', '−2 ₪']].map(([t, sub, v]) => `<div class="row"><div style="flex:1"><div class="t18">${t}</div><div class="mut">${sub}</div></div><span style="font-size:18px;font-weight:800;direction:ltr">${v}</span></div>`).join('')}
</div>
</div>` },
  ],
},
];
