// «سجّل دفعة»: a payment the team received by hand from a driver, all he owes
// or a part of it, how it came (cash, transfer, wallet) and a note (the
// owner, 2026-12-24). It opens in the list window; the server is the judge
// (routes/adminCommissions.js), and takes it only against the amount shown
// here, so pressing twice never pays twice.
// Uses main.js: adminFetch, escapeHtml, shekels, showPopup, askOwnerFirst's
// myApprovalFor, recordDriverPayment, storeBillingOpenId,
// PAYMENT_PARTIAL_MAX_DAYS.
const PAY_VIA_LABELS = Object.freeze({ cash: 'كاش', transfer: 'تحويل', wallet: 'محفظة' });
const PAY_NOTE_MAX = 300;

/** «كاش · وصلت مع أحمد», as plain text, or ''. */
function payExtraText({ payVia, note } = {}) {
  return [PAY_VIA_LABELS[payVia] || '', note || ''].filter(Boolean).join(' · ');
}

/** The two fields every payment by hand has. [prefix]: of their ids. */
function payExtraFields(prefix, { payVia = '', note = '' } = {}) {
  const options = [['', 'بدون تحديد'], ...Object.entries(PAY_VIA_LABELS)]
    .map(([value, label]) => `<option value="${value}"${payVia === value ? ' selected' : ''}>${label}</option>`).join('');
  return `
    <label for="${prefix}Via">كيف وصلت؟</label>
    <select id="${prefix}Via">${options}</select>
    <label for="${prefix}Note">ملاحظة (بتظهر للفريق بس)</label>
    <input id="${prefix}Note" type="text" maxlength="${PAY_NOTE_MAX}" dir="auto" autocomplete="off" value="${escapeHtml(note)}">`;
}

function payExtraValues(prefix) {
  return {
    payVia: document.getElementById(`${prefix}Via`)?.value || '',
    note: String(document.getElementById(`${prefix}Note`)?.value || '').replace(/\s+/g, ' ').trim(),
  };
}

/**
 * What the owner approved for this staff member is filled in the store's
 * payment form too: the payment must be exactly it. [billing]: the store's
 * account as the page shows it.
 */
async function fillApprovedStorePayment(storeId, billing) {
  const approval = await myApprovalFor('storePay', { targetId: storeId });
  const field = (id) => document.getElementById(id);
  // Another store was opened meanwhile, or something is typed already.
  if (approval?.status !== 'approved' || storeBillingOpenId !== String(storeId) || field('storePayNote')?.value) return;
  const { amount, graceDays, payVia, note } = approval.details || {};
  if (Number(amount) !== Number(billing.payable) && Number(amount) !== Number(billing.owed)) {
    field('storeBillingPayKind').value = 'partial';
    field('storeBillingPayAmount').value = amount;
  }
  if (graceDays) field('storeBillingGraceDays').value = graceDays;
  field('storePayVia').value = payVia || '';
  field('storePayNote').value = note || '';
}

/** The driver as the commissions page has him now: what he owes, and whether he is late. */
async function driverOwingNow(driverId) {
  const res = await adminFetch('/admin/commissions');
  if (!res.ok) throw new Error('commissions');
  const data = await res.json();
  return (data.driverRows || []).find((row) => String(row._id) === String(driverId)) || null;
}

async function openDriverPayment(driverId) {
  const content = document.getElementById('listModalContent');
  document.getElementById('listModalTitle').textContent = 'سجّل دفعة من سائق';
  document.getElementById('listModalSub').textContent = 'مبلغ استلمته منه بإيدك، بدون رمز';
  content.innerHTML = '<p class="loading">جاري التحميل...</p>';
  showPopup(document.getElementById('listModal'));
  try {
    const [driver, approval] = await Promise.all([
      driverOwingNow(driverId),
      // What the owner already approved for this staff member is filled in:
      // the payment must be exactly it.
      adminAccount.isOwner ? null : myApprovalFor('commissionPay', { targetId: driverId }),
    ]);
    renderDriverPayment(content, driverId, driver, approval?.status === 'approved' ? approval.details || {} : {});
  } catch (_) {
    content.innerHTML = '<p class="not-found">ما قدرنا نحمّل حساب السائق. جرّب كمان مرة.</p>';
  }
}

function renderDriverPayment(content, driverId, driver, approved) {
  const due = Number(driver?.commission) || 0;
  if (!driver || due <= 0) {
    content.innerHTML = '<p class="not-found">ما على هالسائق إشي هلأ.</p>';
    return;
  }
  const late = driver.billingStage === 'grace' || driver.billingStage === 'frozen';
  // A part that leaves under a shekel is approved as a full payment, for the
  // amount that was typed.
  const almostAll = approved.amount < due && due - approved.amount < 1 && approved.amount !== Math.floor(due);
  const partial = approved.payKind === 'partial' || almostAll;
  content.innerHTML = `
    <form class="payment-code-form" id="driverPaymentForm" novalidate>
      <div class="row"><span class="label">السائق</span><span class="value">${escapeHtml(driver.name)} · ID ${escapeHtml(driver.driverId || '')}</span></div>
      <div class="row"><span class="label">عليه هلأ</span><span class="value"><strong>${shekels(due)}</strong></span></div>
      <fieldset class="payment-kind">
        <legend data-help-part="driver-paid">كم دفع؟</legend>
        <label class="checkbox-line"><input type="radio" name="driverPayKind" value="full"${partial ? '' : ' checked'}> كل اللي عليه</label>
        <label class="checkbox-line"><input type="radio" name="driverPayKind" value="partial"${partial ? ' checked' : ''}> جزء منه</label>
      </fieldset>
      <div class="form-group" id="driverPayPart"${partial ? '' : ' hidden'}>
        <label for="driverPayAmount">المبلغ اللي استلمته (₪)</label>
        <input id="driverPayAmount" type="text" data-number autocomplete="off" inputmode="numeric" dir="ltr" value="${partial ? escapeHtml(approved.amount) : ''}">
        ${late ? `
        <label for="driverPayDays">كم يوم معه يدفع الباقي؟ (1–${PAYMENT_PARTIAL_MAX_DAYS})</label>
        <input id="driverPayDays" type="text" data-number autocomplete="off" inputmode="numeric" dir="ltr" value="${escapeHtml(approved.graceDays || 3)}">
        <small>${driver.billingStage === 'frozen' ? 'بينفتح حسابه' : 'بتطول مهلته'} هالأيام، وإذا ما دفع الباقي بيتجمّد كالعادة.</small>`
    : '<small>الباقي بيضل عليه لآخر شهره كالعادة.</small>'}
      </div>
      <div class="form-group">${payExtraFields('driverPay', approved)}</div>
      <p class="form-error" id="driverPayError" role="alert"></p>
      <button type="submit" class="action-btn payment-code-submit"><i class="fas fa-check" aria-hidden="true"></i> سجّل الدفعة</button>
    </form>`;
  const form = document.getElementById('driverPaymentForm');
  const error = document.getElementById('driverPayError');
  const isPartial = () => form.querySelector('input[name="driverPayKind"]:checked').value === 'partial';
  form.addEventListener('change', () => {
    document.getElementById('driverPayPart').hidden = !isPartial();
    error.textContent = '';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payment = { kind: isPartial() ? 'partial' : 'full', due, ...payExtraValues('driverPay') };
    if (payment.kind === 'partial') {
      payment.amount = Number(document.getElementById('driverPayAmount').value);
      if (!(payment.amount > 0) || payment.amount >= due) {
        error.textContent = `اكتب مبلغ أقل من ${shekels(due)}، أو اختار «كل اللي عليه».`;
        return;
      }
      if (late) {
        payment.graceDays = Number(document.getElementById('driverPayDays').value);
        if (!Number.isInteger(payment.graceDays) || payment.graceDays < 1 || payment.graceDays > PAYMENT_PARTIAL_MAX_DAYS) {
          error.textContent = `اكتب كم يوم معه يدفع الباقي، من 1 إلى ${PAYMENT_PARTIAL_MAX_DAYS}.`;
          return;
        }
      }
    }
    await recordDriverPayment(driverId, driver.name, payment);
  });
}
