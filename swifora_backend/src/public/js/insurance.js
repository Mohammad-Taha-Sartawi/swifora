// The order insurance in the dashboard (the owner, 2026-12-13):
//  - the settings row: on or off, the fee, and the orders customers did not
//    take that wait for the team's decision;
//  - the insurance section of every account card (main.js
//    accountInsuranceSection): what the account has and owes, its lines, and
//    each order not received with all its details, where the team decides.
// The server: routes/adminInsurance.js, services/insurance.js.
// Uses main.js: adminFetch, adminConfirm, adminCan, escapeHtml,
// formatDisplayDateTime, navigateTo, openOrderDetails, searchUserById.

const INSURANCE_REASONS = Object.freeze({
  customer_refused: 'الزبون رفض الاستلام',
  customer_unreachable: 'الزبون لا يرد',
});
const INSURANCE_CASE_STATES = Object.freeze({
  open: ['بانتظار قرار الفريق', 'warn'],
  waived: ['شُطب: لا شيء على الزبون', ''],
  debt: ['دين على الزبون', 'bad'],
  paid: ['دُفع الدين كاملاً', 'good'],
});

function insuranceMoney(value) {
  const amount = Math.round((Number(value) || 0) * 100) / 100;
  return `${amount} ₪`;
}

function insuranceWhen(value) {
  return value ? escapeHtml(formatDisplayDateTime(value)) : '—';
}

async function insuranceRequest(url, options = {}) {
  const response = await adminFetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.message || 'تعذّر التنفيذ. حاول مرة أخرى.');
  return data;
}

function insurancePost(url, body) {
  return insuranceRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
}

// ---- One order not received, with what the team needs to review it ----
function insuranceCaseHtml(c, kind) {
  const [stateText, tone] = INSURANCE_CASE_STATES[c.status] || [c.status, ''];
  const o = c.order || {};
  const shared = (c.beneficiaries || []).map((b) => `${b.role === 'store' ? 'المتجر' : 'السائق'}: ${insuranceMoney(b.amount)} (وصله ${insuranceMoney(b.paid)})`).join('، ');
  const rows = [
    ['الطلب', `#${escapeHtml(String(c.orderId).slice(-8))}${o.storeName ? ` · من متجر «${escapeHtml(o.storeName)}»` : ''}`],
    ['ماذا طلب', escapeHtml(o.description || '—')],
    ['متى طلب', insuranceWhen(o.createdAt)],
    ['متى قُبل السعر', insuranceWhen(o.acceptedAt)],
    ['الأسعار', [
      `التوصيل ${insuranceMoney(o.price)}`,
      o.goodsPrice != null ? `البضاعة ${insuranceMoney(o.goodsPrice)}` : '',
      o.insuranceFee ? `تأمين السائق ${insuranceMoney(o.insuranceFee)}` : '',
      o.storeInsuranceFee ? `تأمين المتجر ${insuranceMoney(o.storeInsuranceFee)}` : '',
      o.debtCharge ? `من دين سابق ${insuranceMoney(o.debtCharge)}` : '',
    ].filter(Boolean).join(' · ')],
    ['من أين', escapeHtml(o.pickup || '—')],
    ['إلى أين', escapeHtml(o.dropoff || '—')],
    ['بلاغ السائق', `${escapeHtml(INSURANCE_REASONS[c.reason] || c.reason)} · ${insuranceWhen(c.reportedAt)}`],
    c.goodsKeptByDriver ? ['الأغراض', 'المتجر ما قبل يرجّعها: بقيت مع السائق'] : null,
    c.status !== 'open' && c.status !== 'waived' ? ['المبلغ', `${insuranceMoney(c.total)} · دُفع ${insuranceMoney(c.paid)} · باقي ${insuranceMoney(c.left)}`] : null,
    shared ? ['لمن', escapeHtml(shared)] : null,
    c.decidedAt ? ['القرار', `${escapeHtml(c.decidedBy || 'الفريق')} · ${insuranceWhen(c.decidedAt)}${c.decisionReason ? ` · ${escapeHtml(c.decisionReason)}` : ''}${c.suspended ? ' · عُلّق الحساب' : ''}`] : null,
  ].filter(Boolean);
  const decide = c.status === 'open' && adminCan('insurance.decide') ? insuranceDecideForm(c) : '';
  return `
    <details class="ins-case" data-case="${escapeHtml(c.id)}" ${c.status === 'open' ? 'open' : ''}>
      <summary><span class="ins-chip ${tone}">${escapeHtml(stateText)}</span> طلب #${escapeHtml(String(c.orderId).slice(-8))} · ${insuranceWhen(c.reportedAt)}</summary>
      <dl class="ins-case-rows">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${v}</dd>`).join('')}</dl>
      <div class="ins-case-links">
        <button type="button" class="action-btn" data-ins-order="${escapeHtml(c.orderId)}"><i class="fas fa-comments" aria-hidden="true"></i> تفاصيل الطلب والمحادثة</button>
        ${kind !== 'user' && c.customer?.publicId ? `<button type="button" class="action-btn" data-ins-search="${escapeHtml(c.customer.publicId)}"><i class="fas fa-user" aria-hidden="true"></i> ملف الزبون ${escapeHtml(c.customer.name || '')}</button>` : ''}
      </div>
      ${decide}
    </details>`;
}

function insuranceDecideForm(c) {
  const hint = c.goodsKeptByDriver
    ? 'الأغراض بقيت مع السائق: عوّضه ثمن البضاعة والمشوار، ولا شيء للمتجر.'
    : c.storeId ? 'المتجر استرجع الأغراض: لا تعويض له عادةً، والسائق يُعوَّض عن المشوار.' : 'عوّض السائق عن المشوار.';
  return `
    <form class="ins-decide" data-case="${escapeHtml(c.id)}" novalidate>
      <p class="ins-hint">${escapeHtml(hint)} المبلغ يُخصم من رصيد الزبون أولاً، والباقي يدفعه مع طلباته القادمة (2 ₪ على الأقل كل مرة)، ويصل لمن تضرّر فوراً.</p>
      <div class="ins-decide-grid">
        ${c.providerId ? '<label>تعويض السائق (₪)<input type="text" name="providerAmount" inputmode="decimal" dir="ltr" data-number maxlength="8"></label>' : ''}
        ${c.storeId ? '<label>تعويض المتجر (₪)<input type="text" name="storeAmount" inputmode="decimal" dir="ltr" data-number maxlength="8"></label>' : ''}
        <label class="ins-wide">السبب (يظهر للزبون)<input type="text" name="reason" maxlength="300"></label>
        <label class="ins-check"><input type="checkbox" name="suspend"> تعليق حساب الزبون أيضاً (وافق على الدفع ثم لم يستلم مرة أخرى)</label>
      </div>
      <div class="ins-decide-actions">
        <button type="submit" class="action-btn danger" data-decision="debt"><i class="fas fa-file-invoice" aria-hidden="true"></i> تسجيل دين على الزبون</button>
        <button type="submit" class="action-btn" data-decision="waive"><i class="fas fa-eraser" aria-hidden="true"></i> شطب: ليس خطأ الزبون</button>
      </div>
      <p class="ins-message" role="status"></p>
    </form>`;
}

function insuranceSummaryHtml(view) {
  const s = view.summary || {};
  if (view.role === 'customer') {
    return `
      <div class="ins-kpis">
        <div class="ins-kpi good"><span>رصيد له</span><strong>${insuranceMoney(s.credit)}</strong></div>
        <div class="ins-kpi ${s.debt > 0 ? 'bad' : ''}"><span>دين عليه</span><strong>${insuranceMoney(s.debt)}</strong></div>
        <div class="ins-kpi"><span>بانتظار التسليم</span><strong>${insuranceMoney(s.pending)}</strong></div>
      </div>`;
  }
  return `
    <div class="ins-kpis">
      <div class="ins-kpi"><span>قبضه للمنصة (تأمين ودين زبائن)</span><strong>${insuranceMoney(s.collected)}</strong></div>
      <div class="ins-kpi good"><span>وصله تعويضاً</span><strong>${insuranceMoney(s.compensation)}</strong></div>
      <div class="ins-kpi ${s.charged > 0 ? 'bad' : ''}"><span>سُجّل عليه لزبائن</span><strong>${insuranceMoney(s.charged)}</strong></div>
    </div>`;
}

function insuranceEntriesHtml(entries) {
  if (!entries.length) return '<p class="ins-empty">لا توجد حركات بعد.</p>';
  const states = { pending: ' (بانتظار التسليم)', voided: ' (أُلغي)' };
  return `
    <details class="ins-entries">
      <summary>الحركات (${escapeHtml(entries.length)})</summary>
      <table class="ins-table">
        <thead><tr><th>متى</th><th>ماذا</th><th>المبلغ</th><th>تفاصيل</th></tr></thead>
        <tbody>${entries.map((e) => `
          <tr class="${e.state === 'voided' ? 'voided' : ''}">
            <td>${insuranceWhen(e.at)}</td>
            <td>${escapeHtml(e.label)}${escapeHtml(states[e.state] || '')}</td>
            <td dir="ltr" class="${e.amount < 0 ? 'bad' : 'good'}">${escapeHtml(insuranceMoney(e.amount))}</td>
            <td>${escapeHtml(e.note || (e.orderId ? `طلب #${String(e.orderId).slice(-8)}` : ''))}</td>
          </tr>`).join('')}</tbody>
      </table>
    </details>`;
}

function insuranceCustomerActions(view, userId) {
  if (view.role !== 'customer' || !adminCan('insurance.credit')) return '';
  return `
    <details class="ins-credit">
      <summary><i class="fas fa-hand-holding-dollar" aria-hidden="true"></i> تعويض الزبون من سائق أو متجر</summary>
      <form class="ins-credit-form" data-user="${escapeHtml(userId)}" novalidate>
        <p class="ins-hint">إذا ألغى سائق أو متجر طلبه بغير حق: المبلغ يُضاف لرصيد الزبون، ويُسجَّل على السائق أو المتجر ضمن ما عليه للمنصة.</p>
        <div class="ins-decide-grid">
          <label>ID السائق أو المتجر<input type="text" name="fromPublicId" inputmode="numeric" dir="ltr" maxlength="12"></label>
          <label>المبلغ (₪)<input type="text" name="amount" inputmode="decimal" dir="ltr" data-number maxlength="8"></label>
          <label class="ins-wide">السبب<input type="text" name="reason" maxlength="300"></label>
        </div>
        <button type="submit" class="action-btn"><i class="fas fa-plus" aria-hidden="true"></i> إضافة الرصيد</button>
        <p class="ins-message" role="status"></p>
      </form>
    </details>
    ${view.summary.credit > 0 ? `<button type="button" class="action-btn" data-ins-refund="${escapeHtml(userId)}"><i class="fas fa-rotate-left" aria-hidden="true"></i> إرجاع رصيده (${escapeHtml(insuranceMoney(view.summary.credit))})</button>` : ''}`;
}

async function loadAccountInsurance(container) {
  const section = typeof container?.querySelector === 'function' ? container.querySelector('.acct-insurance') : null;
  if (!section) return;
  const body = section.querySelector('.ins-body');
  const userId = section.dataset.insuranceId;
  const kind = section.dataset.insuranceKind;
  try {
    const view = await insuranceRequest(`/admin/insurance/accounts/${encodeURIComponent(userId)}`);
    if (!section.isConnected) return;
    const cases = view.cases || [];
    const title = kind === 'user' ? 'طلبات لم يستلمها' : 'طلبات لم يستلمها الزبون';
    body.innerHTML = `
      ${insuranceSummaryHtml(view)}
      <h6 class="ins-sub">${escapeHtml(title)} (${escapeHtml(cases.length)})</h6>
      ${cases.length ? cases.map((c) => insuranceCaseHtml(c, kind)).join('') : '<p class="ins-empty">لا يوجد.</p>'}
      ${insuranceEntriesHtml(view.entries || [])}
      ${insuranceCustomerActions(view, userId)}`;
  } catch (error) {
    body.innerHTML = `<p class="ins-empty">${escapeHtml(error.message || 'تعذّر التحميل.')}</p>`;
  }
}

// ---- Actions inside a card (one listener for every card) ----
document.addEventListener('click', (event) => {
  const decision = event.target.closest('.ins-decide button[data-decision]');
  if (decision) decision.form.dataset.decision = decision.dataset.decision;
  const order = event.target.closest('[data-ins-order]');
  if (order) openOrderDetails(order.dataset.insOrder);
  const customer = event.target.closest('[data-ins-search]');
  if (customer) openInsuranceCustomer(customer.dataset.insSearch);
  const refund = event.target.closest('[data-ins-refund]');
  if (refund) refundInsuranceCredit(refund);
});

// The customer's card, where the team decides.
function openInsuranceCustomer(publicId) {
  navigateTo('users');
  searchUserById(publicId);
}

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (form.classList?.contains('ins-decide')) {
    event.preventDefault();
    await submitInsuranceDecision(form);
  } else if (form.classList?.contains('ins-credit-form')) {
    event.preventDefault();
    await submitInsuranceCredit(form);
  }
});

function insuranceNote(form, text, tone = '') {
  const note = form.querySelector('.ins-message');
  if (note) {
    note.textContent = text || '';
    note.className = `ins-message${tone ? ` ${tone}` : ''}`;
  }
}

async function submitInsuranceDecision(form) {
  if (form.dataset.busy) return;
  const decision = form.dataset.decision || 'debt';
  const values = Object.fromEntries(new FormData(form).entries());
  const total = (Number(values.providerAmount) || 0) + (Number(values.storeAmount) || 0);
  const question = decision === 'waive'
    ? 'شطب البلاغ؟ لا يُسجَّل شيء على الزبون.'
    : `تسجيل ${total} ₪ ديناً على الزبون${values.suspend ? '، وتعليق حسابه' : ''}؟ يصله إشعار بالمبلغ والسبب.`;
  if (!await adminConfirm(question)) return;
  form.dataset.busy = '1';
  insuranceNote(form, 'جاري الحفظ...');
  try {
    const data = await insurancePost(`/admin/insurance/cases/${encodeURIComponent(form.dataset.case)}/decide`, {
      decision,
      providerAmount: values.providerAmount || null,
      storeAmount: values.storeAmount || null,
      reason: values.reason || '',
      suspend: values.suspend === 'on',
    });
    insuranceNote(form, data.message, 'success');
    loadAccountInsurance(form.closest('.acct-insurance')?.parentElement);
    loadInsuranceCases();
  } catch (error) {
    insuranceNote(form, error.message, 'error');
  } finally {
    delete form.dataset.busy;
  }
}

async function submitInsuranceCredit(form) {
  if (form.dataset.busy) return;
  const values = Object.fromEntries(new FormData(form).entries());
  if (!await adminConfirm(`إضافة ${Number(values.amount) || 0} ₪ لرصيد الزبون وتسجيلها على الحساب ${values.fromPublicId || ''}؟`)) return;
  form.dataset.busy = '1';
  insuranceNote(form, 'جاري الحفظ...');
  try {
    const data = await insurancePost(`/admin/insurance/customers/${encodeURIComponent(form.dataset.user)}/credit`, values);
    insuranceNote(form, data.message, 'success');
    loadAccountInsurance(form.closest('.acct-insurance')?.parentElement);
  } catch (error) {
    insuranceNote(form, error.message, 'error');
  } finally {
    delete form.dataset.busy;
  }
}

async function refundInsuranceCredit(button) {
  if (!await adminConfirm('تسجيل إرجاع كامل رصيد التأمين للزبون؟ سلّمه المبلغ بعدها (يُستعمل عند حذف حسابه).')) return;
  try {
    const data = await insurancePost(`/admin/insurance/customers/${encodeURIComponent(button.dataset.insRefund)}/refund`);
    adminConfirm(data.message);
    loadAccountInsurance(button.closest('.acct-insurance')?.parentElement);
  } catch (error) {
    adminConfirm(error.message);
  }
}

// ---- The settings row ----
async function loadInsuranceCases() {
  const list = document.getElementById('insuranceCases');
  if (!list) return;
  try {
    const data = await insuranceRequest('/admin/insurance/cases?status=open');
    const cases = data.cases || [];
    list.innerHTML = cases.length
      ? cases.map((c) => `
        <li>
          <span>طلب #${escapeHtml(String(c.orderId).slice(-8))} · ${escapeHtml(INSURANCE_REASONS[c.reason] || c.reason)} · ${insuranceWhen(c.reportedAt)}</span>
          <span>الزبون: ${escapeHtml(c.customer?.name || '')} (${escapeHtml(c.customer?.publicId || '')})</span>
          ${c.customer?.publicId ? `<button type="button" class="action-btn" data-ins-search="${escapeHtml(c.customer.publicId)}"><i class="fas fa-user" aria-hidden="true"></i> افتح ملف الزبون للقرار</button>` : ''}
        </li>`).join('')
      : '<li class="ins-empty">لا توجد بلاغات بانتظار القرار.</li>';
  } catch (error) {
    list.innerHTML = `<li class="ins-empty">${escapeHtml(error.message)}</li>`;
  }
}

(function insuranceSettingsRow() {
  const row = document.getElementById('insuranceRow');
  if (!row) return;
  const form = document.getElementById('insuranceForm');
  const enabled = document.getElementById('insuranceEnabled');
  const fee = document.getElementById('insuranceFee');
  const state = document.getElementById('insuranceState');
  const note = document.getElementById('insuranceMessage');
  let saving = false;

  function setNote(text, tone) {
    note.textContent = text || '';
    note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  function show(data) {
    enabled.checked = data.enabled === true;
    fee.value = data.fee;
    state.textContent = data.enabled
      ? `مفعّل: ${data.fee} ₪ تُضاف على كل سعر يقبله الزبون (وعلى سعر بضاعة المتجر).`
      : 'متوقف: لا يُضاف شيء على الأسعار.';
    state.dataset.state = data.enabled ? 'set' : 'off';
  }

  async function load() {
    try {
      show(await insuranceRequest('/admin/insurance/settings'));
    } catch (error) {
      state.textContent = error.message;
    }
    loadInsuranceCases();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const value = Number(fee.value);
    const question = enabled.checked
      ? `تفعيل التأمين: ${value} ₪ على كل سعر جديد. تأكّد أن نسخة التطبيق الجديدة نزلت على المتاجر: النسخة القديمة تعرض السعر بدون التأمين. نحفظ؟`
      : 'إيقاف التأمين؟ لا يُضاف شيء على الأسعار الجديدة، وما سُجّل يبقى.';
    if (!await adminConfirm(question)) return;
    saving = true;
    setNote('جاري الحفظ...');
    try {
      const response = await adminFetch('/admin/insurance/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: enabled.checked, fee: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNote(data.message || 'تعذّر الحفظ.', 'error');
        return;
      }
      show(data);
      setNote(data.message || 'تم الحفظ.', 'success');
    } catch {
      setNote('تعذّر الحفظ. تحقق من الاتصال وحاول مرة أخرى.', 'error');
    } finally {
      saving = false;
    }
  });

  row.addEventListener('toggle', () => {
    if (row.open) load();
  });
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'settings' && row.open) load();
  });
})();
