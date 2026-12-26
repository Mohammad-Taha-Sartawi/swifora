// «إضافة زبون» (the owner, 2026-12-24): a customer's account made from the
// dashboard, beside «إضافة سائق» and «إضافة متجر». A popup over الزبائن. When
// the phone or the email has an account already, the answer names it and a
// button opens its file. The server: services/addCustomer.js.
// Uses main.js: adminFetch, emptyFields, escapeHtml, fillGovernorateAndArea,
// loadDashboardStats, loadUsersList, markMissingFields, missingFieldsMessage,
// navigateTo, reportAdminActivity; quick-access.js: quickAccountLink;
// order-window.js: openActionPopup.

const ADD_CUSTOMER_FORM = `
  <p class="order-window-note">الحساب بيشتغل فوراً، بدون ما يسجّل من التطبيق. بيدخل بأول كلمة سر، وأول ما يدخل بينطلب منه يغيّرها.</p>
  <form class="order-action-form" id="addCustomerForm" autocomplete="off" novalidate>
    <div class="form-group"><label for="addCustomerName" data-help-part="add-name">الاسم الكامل</label><input id="addCustomerName" name="fullName" type="text" maxlength="80" required></div>
    <div class="form-group"><label for="addCustomerPhone" data-help-part="add-phone">رقم الجوال</label><input id="addCustomerPhone" name="phone" type="tel" dir="ltr" maxlength="20" placeholder="05XXXXXXXX" required></div>
    <div class="form-group"><label for="addCustomerGovernorate" data-help-part="add-place">المحافظة</label><select id="addCustomerGovernorate" name="governorate" required><option value="">اختر المحافظة...</option></select></div>
    <div class="form-group"><label for="addCustomerArea">القرية / المدينة</label>
      <input type="search" id="addCustomerAreaSearch" class="area-search" placeholder="ابحث عن القرية أو المدينة..." aria-label="ابحث عن القرية أو المدينة" autocomplete="off" disabled>
      <select id="addCustomerArea" name="area" required disabled><option value="">اختر القرية أو المدينة...</option></select>
    </div>
    <div class="form-group"><label for="addCustomerEmail" data-help-part="add-email">الإيميل <small>(اختياري)</small></label><input id="addCustomerEmail" name="email" type="email" dir="ltr" maxlength="254" autocomplete="off"><small>إذا ما عنده إيميل اتركه فاضي، وبنعمله اسم دخول من رقم جواله.</small></div>
    <div class="form-group"><label for="addCustomerPassword" data-help-part="add-password">أول كلمة سر</label><input id="addCustomerPassword" name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" placeholder="12 حرف أو أكثر" required></div>
    <div class="form-group"><label for="addCustomerPasswordConfirm">كلمة السر كمان مرة</label><input id="addCustomerPasswordConfirm" name="passwordConfirm" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>
    <button type="submit" class="action-btn info"><i class="fas fa-user-plus" aria-hidden="true"></i> إضافة الزبون</button>
    <p class="settings-message" id="addCustomerMessage" role="status"></p>
  </form>`;

/** The way to the account that has the phone or email already (safe HTML). */
function existingAccountButton(existing) {
  if (!existing) return '';
  if (existing.pending) {
    const page = existing.kind === 'store' ? 'store-requests' : 'pending-providers';
    return `<button type="button" class="link-button" data-go-page="${page}">افتح «تسجيلات جديدة»</button>`;
  }
  return quickAccountLink(existing.kind, existing.fileId, 'افتح الحساب الموجود');
}

/** What is wrong with the form before it is sent: { text, fields } or null. */
function addCustomerProblem(form) {
  const missing = emptyFields([...form.querySelectorAll('[required]')]);
  if (missing.length) return { text: missingFieldsMessage(missing), fields: missing };
  const { password, passwordConfirm } = form.elements;
  if (password.value.length < 12) return { text: 'أول كلمة سر لازم تكون 12 حرف أو أكثر.', fields: [password] };
  if (password.value !== passwordConfirm.value) return { text: 'كلمتين السر مش زي بعض.', fields: [passwordConfirm] };
  return null;
}

function openAddCustomer() {
  reportAdminActivity('/admin/activity/page', { page: 'add-customer' });
  const popup = openActionPopup('إضافة زبون', ADD_CUSTOMER_FORM);
  const form = popup.content.querySelector('form');
  const message = popup.content.querySelector('#addCustomerMessage');
  fillGovernorateAndArea(form.elements.governorate, form.elements.area);

  const say = (text, tone, extra = '') => {
    message.innerHTML = `${escapeHtml(text)}${extra ? ` ${extra}` : ''}`;
    message.className = `settings-message ${tone}`;
    message.scrollIntoView({ block: 'nearest' });
  };
  message.addEventListener('click', (event) => {
    const page = event.target.closest('[data-go-page]')?.dataset.goPage;
    if (!page) return;
    popup.close();
    navigateTo(page);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const problem = addCustomerProblem(form);
    if (problem) {
      say(problem.text, 'error');
      markMissingFields(problem.fields);
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const res = await adminFetch('/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form).entries())),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        say(data.message || 'ما قدرنا نضيف الزبون. جرّب كمان مرة.', 'error', existingAccountButton(data.existing));
        return;
      }
      form.reset();
      fillGovernorateAndArea(form.elements.governorate, form.elements.area);
      say(data.message, 'success', quickAccountLink('user', data.id, 'افتح ملفه'));
      loadUsersList();
      loadDashboardStats();
    } catch (_) {
      say('انقطع الاتصال. شوف قائمة الزبائن قبل ما تجرّب كمان مرة.', 'error');
    } finally {
      button.disabled = false;
    }
  });
}
