// The order insurance in the dashboard (the owner, 2026-12-13):
//  - its own section «التأمين» (the owner, 2026-12-18): «القضايا» (decide,
//    strike off what is left of a debt), «المحافظ» (every wallet, with the
//    platform's compensation, a customer's credit from a driver or store, a
//    refund) and «الإعداد» (on or off, the fee);
//  - the insurance section of every account card (main.js
//    accountInsuranceSection): what the account has and owes, its lines, and
//    each order not received with all its details, where the team decides.
// The server: routes/adminInsurance.js, services/insurance.js.
// Uses main.js: adminFetch, adminConfirm, adminCan, escapeHtml,
// formatDisplayDateTime, navigateTo, openOrderDetails, searchUserById.

const INSURANCE_REASONS = Object.freeze({
  customer_refused: 'الزبون رفض يستلم',
  customer_unreachable: 'الزبون ما بيرد',
});
const INSURANCE_CASE_STATES = Object.freeze({
  open: ['بيستنى قراركم', 'warn'],
  waived: ['سامحناه: ما عليه إشي', ''],
  debt: ['دين على الزبون', 'bad'],
  paid: ['سدّ الدين كله', 'good'],
  forgiven: ['سامحناه بالباقي', ''],
});

function insuranceMoney(value) {
  const amount = Math.round((Number(value) || 0) * 100) / 100;
  return shekels(amount);
}

function insuranceWhen(value) {
  return value ? escapeHtml(formatDisplayDateTime(value)) : '—';
}

async function insuranceRequest(url, options = {}) {
  const response = await adminFetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.message || 'ما زبط. جرّب كمان مرة.');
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
/** «بوصّلها أنا»: the store delivered it, so there is no driver and no delivery to open. */
const isStoreDeliveryCase = (c) => Boolean(c.storeOrderId) && c.orderId === c.storeOrderId;

function insuranceCaseHtml(c, kind) {
  const [stateText, tone] = INSURANCE_CASE_STATES[c.status] || [c.status, ''];
  const o = c.order || {};
  const own = isStoreDeliveryCase(c);
  const shared = (c.beneficiaries || []).map((b) => `${b.role === 'store' ? 'المتجر' : 'السائق'}: ${insuranceMoney(b.amount)} (وصله ${insuranceMoney(b.paid)})`).join('، ');
  const rows = [
    ['الطلب', `${quickOrderNumber(c.orderId)}${o.storeName ? ` · من متجر «${escapeHtml(o.storeName)}»` : ''}`],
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
    [own ? 'شو قال المتجر' : 'شو قال السائق', `${escapeHtml(INSURANCE_REASONS[c.reason] || c.reason)} · ${insuranceWhen(c.reportedAt)}`],
    c.goodsKeptByDriver ? ['الأغراض', 'المتجر ما قبل يرجّعها: بقيت مع السائق'] : null,
    c.status !== 'open' && c.status !== 'waived' ? ['المبلغ', `${insuranceMoney(c.total)} · اندفع ${insuranceMoney(c.paid)} · باقي ${insuranceMoney(c.left)}`] : null,
    shared ? ['لمن', escapeHtml(shared)] : null,
    c.provider?.name ? ['السائق', escapeHtml(`${c.provider.name} (${c.provider.publicId || ''})`)] : null,
    c.store?.name ? ['المتجر', quickAccountLink('store', c.store.file, c.store.name)] : null,
    c.forgivenAt ? ['الشطب', `${insuranceMoney(c.forgiven)} · ${escapeHtml(c.forgivenBy || 'الفريق')} · ${insuranceWhen(c.forgivenAt)}${c.forgivenReason ? ` · ${escapeHtml(c.forgivenReason)}` : ''}${c.platformPaid ? ` · دفعت سويفورا للمتضرر ${insuranceMoney(c.platformPaid)}` : ''}`] : null,
    c.decidedAt ? ['القرار', `${escapeHtml(c.decidedBy || 'الفريق')} · ${insuranceWhen(c.decidedAt)}${c.decisionReason ? ` · ${escapeHtml(c.decisionReason)}` : ''}${c.suspended ? ' · تجمّد حسابه' : ''}`] : null,
  ].filter(Boolean);
  const decide = c.status === 'open' && adminCan('insurance.decide')
    ? insuranceDecideForm(c)
    : c.status === 'debt' && c.left > 0 && adminCan('insurance.decide') ? insuranceForgiveForm(c) : '';
  return `
    <details class="ins-case" data-case="${escapeHtml(c.id)}" ${c.status === 'open' ? 'open' : ''}>
      <summary><span class="ins-chip ${tone}">${escapeHtml(stateText)}</span> طلب ${quickOrderNumber(c.orderId)} · ${insuranceWhen(c.reportedAt)}</summary>
      <dl class="ins-case-rows">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${v}</dd>`).join('')}</dl>
      <div class="ins-case-links">
        <button type="button" class="action-btn" ${own ? 'data-open-store-order' : 'data-ins-order'}="${escapeHtml(c.orderId)}"><i class="fas fa-comments" aria-hidden="true"></i> تفاصيل الطلب والمحادثة</button>
        ${kind !== 'user' && c.customer?.publicId ? `<button type="button" class="action-btn" data-ins-search="${escapeHtml(c.customer.publicId)}"><i class="fas fa-user" aria-hidden="true"></i> ملف الزبون ${escapeHtml(c.customer.name || '')}</button>` : ''}
      </div>
      ${decide}
    </details>`;
}

function insuranceDecideForm(c) {
  const hint = c.goodsKeptByDriver
    ? 'الأغراض ضلّت مع السائق: عوّضه ثمن البضاعة والمشوار، والمتجر ما إله إشي.'
    : isStoreDeliveryCase(c) ? 'المتجر وصّلها بنفسه ورجعت معه: عوّضه عن المشوار.'
    : c.storeId ? 'المتجر رجّع أغراضه: بالعادة ما إله تعويض، والسائق بنعوّضه عن المشوار.' : 'عوّض السائق عن المشوار.';
  return `
    <form class="ins-decide" data-case="${escapeHtml(c.id)}" novalidate>
      <p class="ins-hint" data-help-part="insurance-decide">${escapeHtml(hint)} المبلغ بينخصم من رصيد الزبون أول، والباقي بيدفعه مع طلباته الجاية (2 ₪ على الأقل كل مرة). واللي تضرّر بيوصله حقه فوراً.</p>
      <div class="ins-decide-grid">
        ${c.providerId ? '<label>تعويض السائق (₪)<input type="text" name="providerAmount" inputmode="decimal" dir="ltr" data-number maxlength="8"></label>' : ''}
        ${c.storeId ? '<label>تعويض المتجر (₪)<input type="text" name="storeAmount" inputmode="decimal" dir="ltr" data-number maxlength="8"></label>' : ''}
        <label class="ins-wide">السبب (يظهر للزبون)<input type="text" name="reason" maxlength="300"></label>
        <label class="ins-check"><input type="checkbox" name="suspend"> جمّد حساب الزبون كمان (وافق يدفع ورجع ما استلم)</label>
      </div>
      <div class="ins-decide-actions">
        <button type="submit" class="action-btn danger" data-decision="debt"><i class="fas fa-file-invoice" aria-hidden="true"></i> دين على الزبون</button>
        <button type="submit" class="action-btn" data-decision="waive"><i class="fas fa-eraser" aria-hidden="true"></i> سامحه: مش غلطة الزبون</button>
      </div>
      <p class="ins-message" role="status"></p>
    </form>`;
}

/** A debt with something left: strike it off (the platform may pay those harmed). */
function insuranceForgiveForm(c) {
  const owed = (c.beneficiaries || []).reduce((sum, b) => sum + Math.max(0, (Number(b.amount) || 0) - (Number(b.paid) || 0)), 0);
  return `
    <form class="ins-forgive" data-case="${escapeHtml(c.id)}" novalidate>
      <p class="ins-hint">باقي على الزبون ${escapeHtml(insuranceMoney(c.left))}. إذا سامحته ما بيضل عليه إشي، واللي وصل للسائق أو المتجر بيضل إله.</p>
      <div class="ins-decide-grid">
        <label class="ins-wide">السبب (يظهر للزبون)<input type="text" name="reason" maxlength="300"></label>
        ${owed > 0 ? `<label class="ins-check"><input type="checkbox" name="payHarmed" checked> سويفورا بتعوّض المتضرر الباقي (${escapeHtml(insuranceMoney(owed))})</label>` : ''}
      </div>
      <div class="ins-decide-actions">
        <button type="submit" class="action-btn"><i class="fas fa-eraser" aria-hidden="true"></i> سامحه بالباقي</button>
      </div>
      <p class="ins-message" role="status"></p>
    </form>`;
}

/** A driver's or store's card: the platform pays them for a loss by hand. */
function insuranceCompensateForm(userId) {
  if (!adminCan('insurance.credit')) return '';
  return `
    <details class="ins-credit">
      <summary><i class="fas fa-hand-holding-dollar" aria-hidden="true"></i> تعويض من سويفورا</summary>
      <form class="ins-compensate-form" data-account="${escapeHtml(userId)}" novalidate>
        <p class="ins-hint">لخسارة ما في زبون نسجّلها عليه: المبلغ بينخصم من اللي عليه لسويفورا، وإذا ما عليه إشي بصير إله.</p>
        <div class="ins-decide-grid">
          <label>المبلغ (₪)<input type="text" name="amount" inputmode="decimal" dir="ltr" data-number maxlength="8"></label>
          <label class="ins-wide">السبب<input type="text" name="reason" maxlength="300"></label>
        </div>
        <button type="submit" class="action-btn"><i class="fas fa-plus" aria-hidden="true"></i> تعويض</button>
        <p class="ins-message" role="status"></p>
      </form>
    </details>`;
}

function insuranceSummaryHtml(view) {
  const s = view.summary || {};
  if (view.role === 'customer') {
    return `
      <div class="ins-kpis">
        <div class="ins-kpi good"><span>رصيد له</span><strong>${insuranceMoney(s.credit)}</strong></div>
        <div class="ins-kpi ${s.debt > 0 ? 'bad' : ''}"><span>دين عليه</span><strong>${insuranceMoney(s.debt)}</strong></div>
        <div class="ins-kpi"><span>لسا ما تسلّم الطلب</span><strong>${insuranceMoney(s.pending)}</strong></div>
      </div>`;
  }
  return `
    <div class="ins-kpis">
      <div class="ins-kpi"><span>قبضه لسويفورا (تأمين ودين زبائن)</span><strong>${insuranceMoney(s.collected)}</strong></div>
      <div class="ins-kpi good"><span>وصله تعويضاً</span><strong>${insuranceMoney(s.compensation)}</strong></div>
      <div class="ins-kpi ${s.charged > 0 ? 'bad' : ''}"><span>عليه لزبائن</span><strong>${insuranceMoney(s.charged)}</strong></div>
    </div>`;
}

function insuranceEntriesHtml(entries) {
  if (!entries.length) return '<p class="ins-empty">لسا ما صار إشي.</p>';
  const states = { pending: ' (لسا ما تسلّم الطلب)', voided: ' (أُلغي)' };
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
        <p class="ins-hint">إذا سائق أو متجر لغى طلبه بدون حق: المبلغ بيصير رصيد للزبون، وبينحسب على السائق أو المتجر مع اللي عليه لسويفورا.</p>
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

/**
 * «بدون تأمين» of a customer or a store, for the owner (2026-12-24), with
 * what it costs the driver; the others read it when it is so.
 */
function insuranceExemptHtml(view, userId) {
  if (view.role === 'provider') return '';
  const about = view.role === 'store' ? 'طلبات زبائن هالمتجر' : 'طلبات هالزبون';
  const state = view.exempt ? `<p class="ins-hint"><span class="ins-chip warn">بدون تأمين</span> ما بينزاد تأمين على ${about} الجديدة.</p>` : '';
  if (!adminAccount.isOwner) return state;
  const button = view.exempt
    ? accountActionButton('setInsuranceExemption', [userId, view.role, ''], 'رجّع التأمين', 'shield-alt')
    : accountActionButton('setInsuranceExemption', [userId, view.role, 'exempt'], 'استثنيه من التأمين', 'ban');
  return `${state}<div class="ins-exempt">${button}<p class="ins-hint">إذا رفض يستلم، السائق ما بيكون إله تعويض من التأمين على هالطلب.</p></div>`;
}

/** The owner's button above; what runs now keeps what it had. */
async function changeInsuranceExemption(userId, role, exempt) {
  const about = role === 'store' ? 'طلبات زبائن المتجر' : 'طلبات الزبون';
  if (!await adminConfirm(exempt
    ? `تشيل التأمين عن ${about} الجديدة؟\nإذا رفض يستلم، السائق ما بيكون إله تعويض من التأمين على هالطلب.\nالطلبات اللي ماشية هلأ بتضل زي ما هي.`
    : `ترجّع التأمين على ${about} الجديدة؟`)) return;
  try {
    const data = await insuranceRequest(`/admin/insurance/accounts/${encodeURIComponent(userId)}/exemption`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exempt }),
    });
    adminAlert(data.message);
  } catch (error) {
    adminAlert(error.message);
  }
  document.querySelectorAll('.acct-insurance').forEach((section) => {
    if (section.dataset.insuranceId === String(userId)) loadAccountInsurance(section.parentElement);
  });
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
    const title = kind === 'user' ? 'طلبات ما استلمها' : 'طلبات ما استلمها الزبون';
    body.innerHTML = `
      ${insuranceSummaryHtml(view)}
      ${insuranceExemptHtml(view, userId)}
      <h6 class="ins-sub">${escapeHtml(title)} (${escapeHtml(cases.length)})</h6>
      ${cases.length ? cases.map((c) => insuranceCaseHtml(c, kind)).join('') : '<p class="ins-empty">ما في.</p>'}
      ${insuranceEntriesHtml(view.entries || [])}
      ${insuranceCustomerActions(view, userId)}
      ${view.role !== 'customer' ? insuranceCompensateForm(userId) : ''}`;
  } catch (error) {
    body.innerHTML = `<p class="ins-empty">${escapeHtml(error.message || 'ما قدرنا نحمّل.')}</p>`;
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
  } else if (form.classList?.contains('ins-forgive')) {
    event.preventDefault();
    await submitInsuranceForgive(form);
  } else if (form.classList?.contains('ins-compensate-form')) {
    event.preventDefault();
    await submitInsuranceCompensate(form);
  }
});

function insuranceNote(form, text, tone = '') {
  const note = form.querySelector('.ins-message');
  if (note) {
    note.textContent = text || '';
    note.className = `ins-message${tone ? ` ${tone}` : ''}`;
  }
}

/** What the server would refuse is said on the form, before anything is asked: true when something is missing. */
function insuranceMissing(form, { amount, noAmount = 'اكتب المبلغ.', reason, noReason = 'اكتب السبب.' }) {
  const missing = amount !== undefined && !(Number(amount) > 0) ? noAmount : (String(reason || '').trim() ? '' : noReason);
  if (missing) insuranceNote(form, missing, 'error');
  return Boolean(missing);
}
const CUSTOMER_READS_REASON = 'اكتب السبب: يظهر للزبون.';

async function submitInsuranceDecision(form) {
  if (form.dataset.busy) return;
  const decision = form.dataset.decision || 'debt';
  const values = Object.fromEntries(new FormData(form).entries());
  const total = (Number(values.providerAmount) || 0) + (Number(values.storeAmount) || 0);
  if (decision !== 'waive' && insuranceMissing(form, {
    amount: total, noAmount: 'اكتب مبلغ التعويض.', reason: values.reason, noReason: CUSTOMER_READS_REASON,
  })) return;
  const question = decision === 'waive'
    ? 'نشطبها؟ ما بينسجّل إشي على الزبون.'
    : `تسجيل ${shekels(total)} ديناً على الزبون${values.suspend ? '، وتعليق حسابه' : ''}؟ يصله إشعار بالمبلغ والسبب.`;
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
    insuranceRefresh(form);
  } catch (error) {
    insuranceNote(form, error.message, 'error');
  } finally {
    delete form.dataset.busy;
  }
}

/** After a change: the account card it was on, and the section's pages. */
function insuranceRefresh(element) {
  loadAccountInsurance(element?.closest('.acct-insurance')?.parentElement);
  if (document.getElementById('insuranceCaseList')?.contains(element)) loadInsuranceCasesPage();
  if (document.getElementById('insuranceWalletList')?.contains(element)) loadInsuranceWallets();
}

async function submitInsuranceForgive(form) {
  if (form.dataset.busy) return;
  const values = Object.fromEntries(new FormData(form).entries());
  const payHarmed = values.payHarmed === 'on';
  if (insuranceMissing(form, { reason: values.reason, noReason: CUSTOMER_READS_REASON })) return;
  if (!await adminConfirm(`شطب باقي الدين عن الزبون${payHarmed ? '، وسويفورا بتعوّض المتضرر الباقي' : ''}؟ بيوصل الزبون إشعار بالسبب.`)) return;
  form.dataset.busy = '1';
  insuranceNote(form, 'جاري الحفظ...');
  try {
    const data = await insurancePost(`/admin/insurance/cases/${encodeURIComponent(form.dataset.case)}/forgive`, { reason: values.reason || '', payHarmed });
    insuranceNote(form, data.message, 'success');
    insuranceRefresh(form);
  } catch (error) {
    insuranceNote(form, error.message, 'error');
  } finally {
    delete form.dataset.busy;
  }
}

async function submitInsuranceCompensate(form) {
  if (form.dataset.busy) return;
  const values = Object.fromEntries(new FormData(form).entries());
  if (insuranceMissing(form, { amount: values.amount || 0, reason: values.reason })) return;
  // Staff ask the owner first (the owner, 2026-12-18).
  if (await askOwnerFirst('insuranceCompensate', { targetId: form.dataset.account, amount: Number(values.amount) || 0, note: values.reason || '' },
    `تعويض ${shekels(values.amount)} من سويفورا، بينخصم من اللي عليه لسويفورا.`)) return;
  if (!await adminConfirm(`تعويض ${shekels(values.amount)} من سويفورا؟ بينخصم من اللي عليه لسويفورا.`)) return;
  form.dataset.busy = '1';
  insuranceNote(form, 'جاري الحفظ...');
  try {
    const data = await insurancePost(`/admin/insurance/accounts/${encodeURIComponent(form.dataset.account)}/compensate`, values);
    insuranceNote(form, data.message, 'success');
    insuranceRefresh(form);
  } catch (error) {
    insuranceNote(form, error.message, 'error');
  } finally {
    delete form.dataset.busy;
  }
}

async function submitInsuranceCredit(form) {
  if (form.dataset.busy) return;
  const values = Object.fromEntries(new FormData(form).entries());
  if (insuranceMissing(form, { amount: values.amount || 0, reason: values.reason })) return;
  if (!await adminConfirm(`إضافة ${shekels(values.amount)} لرصيد الزبون وتسجيلها على الحساب ${values.fromPublicId || ''}؟`)) return;
  form.dataset.busy = '1';
  insuranceNote(form, 'جاري الحفظ...');
  try {
    const data = await insurancePost(`/admin/insurance/customers/${encodeURIComponent(form.dataset.user)}/credit`, values);
    insuranceNote(form, data.message, 'success');
    insuranceRefresh(form);
  } catch (error) {
    insuranceNote(form, error.message, 'error');
  } finally {
    delete form.dataset.busy;
  }
}

async function refundInsuranceCredit(button) {
  if (button.dataset.busy) return;
  if (await askOwnerFirst('insuranceRefund', { targetId: button.dataset.insRefund }, 'ترجيع رصيد التأمين كله للزبون.')) return;
  if (!await adminConfirm('نسجّل إنه رصيد التأمين كله رجع للزبون؟ سلّمه المبلغ بإيدك بعدها (بنستعملها لما بده يحذف حسابه).')) return;
  try {
    button.dataset.busy = '1';
    const data = await insurancePost(`/admin/insurance/customers/${encodeURIComponent(button.dataset.insRefund)}/refund`);
    adminConfirm(data.message);
    insuranceRefresh(button);
  } catch (error) {
    adminConfirm(error.message);
  } finally {
    delete button.dataset.busy;
  }
}

// ---- «القضايا» ----
const INSURANCE_CASE_CHIPS = Object.freeze([
  ['open', 'بتستنى القرار'],
  ['debt', 'عليها دين'],
  ['paid', 'سدّوا الدين'],
  ['forgiven', 'سامحناهم بالباقي'],
  ['waived', 'سامحناهم'],
  ['all', 'الكل'],
]);
let insuranceCaseChip = 'open';

async function loadInsuranceCasesPage() {
  const list = document.getElementById('insuranceCaseList');
  const chips = document.getElementById('insuranceCaseChips');
  if (!list) return;
  if (chips) {
    chips.innerHTML = INSURANCE_CASE_CHIPS.map(([key, label]) => `<button type="button" class="status-chip${key === insuranceCaseChip ? ' active' : ''}" data-ins-case-chip="${key}" aria-pressed="${key === insuranceCaseChip}">${escapeHtml(label)}</button>`).join('');
  }
  try {
    const data = await insuranceRequest(`/admin/insurance/cases?status=${encodeURIComponent(insuranceCaseChip)}`);
    const cases = data.cases || [];
    list.innerHTML = cases.length
      ? cases.map((c) => insuranceCaseHtml(c, 'page')).join('')
      : `<p class="follow-up-empty">${insuranceCaseChip === 'open' ? 'ما في إشي بيستنى قرارك.' : 'ما في إشي هون.'}</p>`;
  } catch (error) {
    list.innerHTML = `<p class="follow-up-empty">${escapeHtml(error.message)}</p>`;
  }
}

// ---- «المحافظ» ----
const INSURANCE_WALLET_CHIPS = Object.freeze([
  ['all', 'الكل', () => true],
  ['debt', 'زبائن عليهم دين', (a) => a.debt > 0],
  ['credit', 'زبائن إلهم رصيد', (a) => a.credit > 0],
  ['provider', 'سائقين', (a) => a.role === 'provider'],
  ['store', 'متاجر', (a) => a.role === 'store'],
]);
const INSURANCE_ROLE_KINDS = Object.freeze({ customer: 'user', provider: 'driver', store: 'store' });
let insuranceWalletChip = 'all';
let insuranceWalletRows = [];

async function loadInsuranceWallets() {
  const list = document.getElementById('insuranceWalletList');
  if (!list) return;
  try {
    const data = await insuranceRequest('/admin/insurance/wallets');
    insuranceWalletRows = data.accounts || [];
    const t = data.totals || {};
    const totals = document.getElementById('insuranceTotals');
    if (totals) {
      const tile = (tone, icon, number, title, chip) => `<button type="button" class="home-counter ${tone}" data-${chip.startsWith('case:') ? 'ins-go-cases' : 'ins-wallet-chip'}="${escapeHtml(chip.replace('case:', ''))}"><span class="home-counter-icon"><i class="fas ${icon}" aria-hidden="true"></i></span><span class="home-counter-number">${escapeHtml(number)}</span><span class="home-counter-title">${escapeHtml(title)}</span></button>`;
      totals.innerHTML = [
        tile('tone-warning', 'fa-scale-balanced', String(t.openCases || 0), 'بتستنى قرارك', 'case:open'),
        tile('tone-danger', 'fa-file-invoice', insuranceMoney(t.debt), 'ديون على الزبائن', 'debt'),
        tile('tone-primary', 'fa-piggy-bank', insuranceMoney(t.credit), 'رصيد للزبائن', 'credit'),
        tile('tone-gold', 'fa-hand-holding-dollar', insuranceMoney(t.compensation), `تعويضات (منها من سويفورا ${insuranceMoney(t.platformPaid)})`, 'provider'),
      ].join('');
    }
    renderInsuranceWallets();
  } catch (error) {
    list.innerHTML = `<p class="follow-up-empty">${escapeHtml(error.message)}</p>`;
  }
}

function renderInsuranceWallets() {
  const list = document.getElementById('insuranceWalletList');
  const chips = document.getElementById('insuranceWalletChips');
  if (!list) return;
  const chip = INSURANCE_WALLET_CHIPS.find(([key]) => key === insuranceWalletChip) || INSURANCE_WALLET_CHIPS[0];
  if (chips) {
    chips.innerHTML = INSURANCE_WALLET_CHIPS.map(([key, label, test]) => `<button type="button" class="status-chip${key === chip[0] ? ' active' : ''}" data-ins-wallet-chip="${key}" aria-pressed="${key === chip[0]}">${escapeHtml(label)} <span class="status-chip-count">${escapeHtml(String(insuranceWalletRows.filter(test).length))}</span></button>`).join('');
  }
  const shown = insuranceWalletRows.filter(chip[2]);
  if (!shown.length) {
    list.innerHTML = `<p class="follow-up-empty">${insuranceWalletRows.length ? 'ما في حدا هون.' : 'لسا ما في حدا إله أو عليه من التأمين.'}</p>`;
    return;
  }
  list.innerHTML = shown.map((a) => {
    const kind = INSURANCE_ROLE_KINDS[a.role];
    const key = a.role === 'store' ? a.storeId : (a.publicId || a.id);
    const roleName = { customer: 'زبون', provider: 'سائق', store: 'متجر' }[a.role] || '';
    const figures = a.role === 'customer'
      ? [a.debt ? `<span class="bad">عليه ${escapeHtml(insuranceMoney(a.debt))}</span>` : '', a.credit ? `<span class="good">إله ${escapeHtml(insuranceMoney(a.credit))}</span>` : '', a.pending ? `<small>لسا ما تسلّم الطلب ${escapeHtml(insuranceMoney(a.pending))}</small>` : '']
      : [a.compensation ? `<span class="good">وصله تعويض ${escapeHtml(insuranceMoney(a.compensation))}</span>` : '', a.charged ? `<span class="bad">انسجل عليه لزبائن ${escapeHtml(insuranceMoney(a.charged))}</span>` : '', a.collected ? `<small>قبض لسويفورا ${escapeHtml(insuranceMoney(a.collected))}</small>` : ''];
    const actions = a.role === 'customer'
      ? insuranceCustomerActions({ role: 'customer', summary: { credit: a.credit } }, a.id)
      : insuranceCompensateForm(a.id);
    return `<div class="money-due-row ins-wallet-row${a.debt > 0 ? ' is-frozen' : ''}">
      <span class="money-due-avatar ${a.role === 'store' ? 'store' : ''}" aria-hidden="true">${escapeHtml((String(a.name).trim()[0]) || '•')}</span>
      <span class="money-due-who"><strong>${quickAccountLink(kind, key, a.name || roleName)}</strong><small>${escapeHtml([roleName, a.publicId ? `ID ${a.publicId}` : '', a.last ? `آخر حركة ${formatDisplayDateTime(a.last)}` : ''].filter(Boolean).join(' · '))}</small></span>
      <span class="money-due-amount">${figures.filter(Boolean).join('')}</span>
      <div class="ins-wallet-actions">${actions}</div>
    </div>`;
  }).join('');
}

document.addEventListener('click', (event) => {
  const caseChip = event.target.closest('[data-ins-case-chip]');
  if (caseChip) {
    insuranceCaseChip = caseChip.dataset.insCaseChip;
    loadInsuranceCasesPage();
  }
  const walletChip = event.target.closest('[data-ins-wallet-chip]');
  if (walletChip) {
    insuranceWalletChip = walletChip.dataset.insWalletChip;
    renderInsuranceWallets();
  }
  const goCases = event.target.closest('[data-ins-go-cases]');
  if (goCases) {
    insuranceCaseChip = goCases.dataset.insGoCases;
    navigateTo('insurance-cases');
  }
});

// ---- «الإعداد» ----
(function insuranceSettingsPage() {
  const panel = document.getElementById('insurancePanel');
  if (!panel) return;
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
      ? `شغّال: ${shekels(data.fee)} بتنزاد على كل سعر بيقبله الزبون (وعلى سعر بضاعة المتجر).`
      : 'مطفي: ما بينزاد إشي على الأسعار.';
    state.dataset.state = data.enabled ? 'set' : 'off';
  }

  async function load() {
    try {
      show(await insuranceRequest('/admin/insurance/settings'));
    } catch (error) {
      state.textContent = error.message;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const value = Number(fee.value);
    const question = enabled.checked
      ? `تشغيل التأمين: ${shekels(value)} زيادة على كل سعر جديد. تأكد إنه النسخة الجديدة نزلت على المتاجر: النسخة القديمة بتعرض السعر بدون التأمين. نحفظ؟`
      : 'تطفي التأمين؟ ما بينزاد إشي على الأسعار الجديدة، واللي انسجّل بيضل.';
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
        setNote(data.message || 'ما انحفظ.', 'error');
        return;
      }
      show(data);
      setNote(data.message || 'انحفظ.', 'success');
    } catch {
      setNote('ما انحفظ. تأكد من الإنترنت وجرّب كمان مرة.', 'error');
    } finally {
      saving = false;
    }
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'insurance-settings') load();
  });
})();
