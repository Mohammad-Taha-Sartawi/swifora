// The money tools of 2026-12-24 (the owner's list), each a button where it
// belongs and, when something is typed, a popup in front of it:
//  - «تراجع عن آخر دفعة» on a store's account;
//  - «فك القفل» of the payment code, for a driver and a store;
//  - «عمولة خاصة» in the driver's file (the owner only);
//  - «اعفِ من العمولة» in the order's window, and its undo;
//  - «رجّعنا مصاري للزبون» in the order's window and the customer's file.
// The server is the judge: routes/adminCommissionExemptions.js,
// routes/adminCustomerRefunds.js, routes/adminCommissions.js,
// routes/adminStores.js and routes/adminPaymentConfirmation.js.
// Uses main.js: adminFetch, adminAlert, adminConfirm, adminPrompt, adminCan,
// askOwnerFirst, myApprovalFor, accountActionButton, accountSection, escapeHtml,
// shekels, formatDisplayDateTime, storeBillingRequest, searchDriverById,
// accountFileShown, openPaymentCodeWindow, searchPaymentDriver; order-window.js:
// openActionPopup, refreshOrderWindows; record-payment.js: PAY_VIA_LABELS.
(function moneyExtras() {
  const FAILED = 'ما في اتصال. حدّث الصفحة وشوف شو صار قبل ما تعيد.';
  const SIDES = Object.freeze({ driver: 'السائق', store: 'المتجر' });
  const REASON_MAX = 300;
  const when = (value) => escapeHtml(formatDisplayDateTime(value));

  /** { ok, code, message } of a change sent to the server. */
  async function send(url, method, body = {}) {
    try {
      const res = await adminFetch(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      const ok = res.ok && data.success === true;
      return { ok, code: data.code || '', message: data.message || data.error || (ok ? 'تم.' : 'ما زبطت. جرّب كمان مرة.') };
    } catch (_) {
      return { ok: false, code: '', message: FAILED };
    }
  }

  // ---- «تراجع عن آخر دفعة» of a store ----

  /** The store's last payment and its button; '' when none can be undone. */
  function storePaymentUndoPart(storeId, undoable) {
    if (!undoable) return '';
    return `<div class="acct-quick store-payment-undo"><span>آخر دفعة: ${shekels(undoable.amount)} — ${when(undoable.at)}</span>
      ${accountActionButton('undoStoreBillingPayment', [storeId, undoable.id, undoable.amount], 'تراجع عن هالدفعة', 'rotate-left', 'undo-commission')}</div>`;
  }

  async function undoStorePayment(storeId, paymentId, amount) {
    const what = `التراجع عن دفعة ${shekels(amount)}: بيرجع المبلغ على المتجر زي ما كان، وفاتورتها بتصير ملغاة`;
    if (await askOwnerFirst('storePayUndo', { targetId: storeId, actionId: paymentId }, `${what}.`)) return;
    if (!await adminConfirm(`${what}. متأكد؟`)) return;
    await storeBillingRequest(storeId, `/payments/${encodeURIComponent(paymentId)}/undo`, {}, (data) => data.message);
  }

  // ---- «فك القفل» of the payment code ----

  /** [lock]: { lockedUntil, unlockedAt, unlockedByName }. '' when it was never locked. */
  function codeLockPart(kind, id, lock) {
    if (lock?.lockedUntil) {
      return `<p class="code-lock-line"><span class="unpaid-badge">رمز الدفع مقفول</span> كتب رموز غلط، ومقفول لحد ${when(lock.lockedUntil)}.
        ${accountActionButton('unlockPaymentCode', [kind, id], 'فك القفل هلأ', 'lock-open', 'activate')}</p>`;
    }
    if (!lock?.unlockedAt) return '';
    return `<p class="code-lock-line"><small>آخر مرة انفك قفل رمز الدفع: ${when(lock.unlockedAt)}${lock.unlockedByName ? ` · ${escapeHtml(lock.unlockedByName)}` : ''}</small></p>`;
  }

  async function unlockCode(kind, id) {
    if (kind === 'store') {
      await storeBillingRequest(id, '/unlock-code', {}, (data) => data.message);
      return;
    }
    const answer = await send(`/admin/payment-confirmation/${encodeURIComponent(id)}/unlock-code`, 'POST');
    adminAlert(answer.message);
    // Wherever he is shown: the code's window, its page, his file.
    if (document.querySelector('#listModal.show .code-lock-line')) openPaymentCodeWindow(id);
    if (document.getElementById('paymentDriverResult')?.dataset.driverId === String(id)) searchPaymentDriver();
    if (accountFileShown('driver')) searchDriverById(id);
  }

  // ---- «عمولة خاصة» of a driver ----

  const OWN_WAITS = Object.freeze({
    subscription: 'السائق على الاشتراك الشهري: ما إلها أثر عليه لحد ما يرجع للدفع عن كل طلب.',
    free: 'السائق بأيامه المجانية: ما إلها أثر عليه لحد ما تخلص.',
  });

  /** The row of his file, or null while he is on the common one. */
  function ownCommissionField(own) {
    if (!own || own.value === null) return null;
    const waits = OWN_WAITS[own.waits] ? `<br><small>${escapeHtml(OWN_WAITS[own.waits])}</small>` : '';
    return ['عمولته الخاصة', `<strong>${shekels(own.value)}</strong> على كل طلب بدل ${shekels(own.common)}${own.setAt ? ` <small>من ${when(own.setAt)}${own.byName ? ` · ${escapeHtml(own.byName)}` : ''}</small>` : ''}${waits}`];
  }

  function ownCommissionButton(id, name, own) {
    if (!own || !adminAccount.isOwner) return '';
    return accountActionButton('editOwnCommission', [id, name, own.value ?? '', own.common, own.max, own.waits], own.value === null ? 'عمولة خاصة' : 'غيّر عمولته الخاصة', 'percent');
  }

  function openOwnCommission(id, name, value, common, max, waits) {
    const popup = openActionPopup('عمولة خاصة للسائق', `
      <form class="payment-code-form" novalidate>
        <p>${escapeHtml(name)} · العمولة العادية ${shekels(common)} على كل طلب${value === '' ? '' : `، وعمولته هلأ ${shekels(value)}`}.</p>
        ${OWN_WAITS[waits] ? `<p class="payment-code-hint">${escapeHtml(OWN_WAITS[waits])}</p>` : ''}
        <div class="form-group">
          <label for="ownCommissionValue" data-help-part="own-commission">عمولته على كل طلب (₪)</label>
          <input id="ownCommissionValue" name="value" type="text" data-number inputmode="decimal" dir="ltr" autocomplete="off" maxlength="6" value="${escapeHtml(value)}">
          <small>من 0 إلى ${shekels(max)}، بأنصاف الشيكل (مثلاً 0.5). الضريبة عليها زي العادة.</small>
          <small>بتمشي على الطلبات اللي بينقبل عرضه عليها من هلأ وطالع. الطلبات القديمة ما بتتغيّر، وبيوصله إشعار.</small>
        </div>
        <p class="form-error" role="alert"></p>
        <div class="acct-quick">
          <button type="submit" class="action-btn info"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button>
          ${value === '' ? '' : '<button type="button" class="action-btn" data-own-back><i class="fas fa-rotate-left" aria-hidden="true"></i> رجّعه للعادي</button>'}
        </div>
      </form>`);
    const form = popup.content.querySelector('form');
    const save = async (next, question) => {
      if (!await adminConfirm(question)) return;
      form.querySelectorAll('button').forEach((button) => { button.disabled = true; });
      const answer = await send(`/admin/commissions/own-rate/${encodeURIComponent(id)}`, 'PUT', { value: next });
      form.querySelectorAll('button').forEach((button) => { button.disabled = false; });
      if (!answer.ok) { form.querySelector('.form-error').textContent = answer.message; return; }
      popup.close();
      adminAlert(answer.message);
      if (accountFileShown('driver')) searchDriverById(id);
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const typed = form.elements.value.value.trim();
      if (typed === '' || !Number.isFinite(Number(typed))) { form.querySelector('.form-error').textContent = 'اكتب المبلغ، مثلاً 0.5'; return; }
      save(Number(typed), `عمولة ${name} تصير ${shekels(typed)} على كل طلب جديد؟`);
    });
    form.querySelector('[data-own-back]')?.addEventListener('click', () => save(null, `ترجّع ${name} للعمولة العادية (${shekels(common)})؟`));
  }

  // ---- «اعفِ من العمولة» in the order's window ----

  function exemptionLine(item) {
    const side = SIDES[item.side];
    if (item.active) {
      const { active } = item;
      return `<p class="order-window-note">انعفى من عمولة ${side} (${shekels(active.amount)}) · ${when(active.at)}${active.byName ? ` · ${escapeHtml(active.byName)}` : ''}. السبب: ${escapeHtml(active.reason || '—')}
        ${accountActionButton('undoOrderExemption', [item.kind, item.id, active.id, active.amount], 'تراجع عن الإعفاء', 'rotate-left')}</p>`;
    }
    return accountActionButton('exemptOrderCommission', [item.kind, item.id, item.amount, item.paid ? 'paid' : ''], `اعفِ ${side} من العمولة (${shekels(item.amount)})`, 'hand-holding-dollar');
  }

  function refundLine(refund) {
    return `<p class="order-window-note${refund.cancelledAt ? ' is-cancelled' : ''}">${refund.cancelledAt ? 'ملغي: ' : ''}رجّعنا للزبون ${shekels(refund.amount)} (${escapeHtml(refund.how)}) · ${when(refund.at)}${refund.byName ? ` · ${escapeHtml(refund.byName)}` : ''}. السبب: ${escapeHtml(refund.reason || '—')}</p>`;
  }

  /** What the money part of the order's window gets from here ([file]: services/orderFile.js). */
  function orderMoneyExtras(file) {
    const customer = file.people?.customer;
    const parts = [
      ...(file.exemptions || []).map(exemptionLine),
      ...(file.refunds || []).map(refundLine),
      file.canRefund && adminCan('customerRefunds.manage')
        ? accountActionButton('recordCustomerRefund', [customer.id, customer.name, file.kind, file.id, file.number], 'رجّعنا مصاري للزبون', 'rotate-left')
        : '',
    ].filter(Boolean);
    return parts.length ? `<div class="order-window-block order-money-extras">${parts.join('')}</div>` : '';
  }

  async function exemptOrder(kind, id, amount, paid) {
    const side = SIDES[kind === 'order' ? 'driver' : 'store'];
    const approval = adminAccount.isOwner ? null : await myApprovalFor('commissionExempt', { targetId: id });
    // Approved: exactly what the owner read is sent.
    let reason = approval?.status === 'approved' ? approval.details?.note : null;
    const what = `إعفاء الطلب ${id.slice(-8).toUpperCase()} من عمولة ${side} (${shekels(amount)})${paid ? '. العمولة مدفوعة، فبتصير رصيد إله بينزل عن اللي عليه' : ''}`;
    if (reason) {
      if (!await adminConfirm(`${what}؟\nالسبب: ${reason}`)) return;
    } else {
      reason = await adminPrompt(`${what}.\nاكتب السبب:`);
      if (reason === null) return;
      reason = String(reason).replace(/\s+/g, ' ').trim();
      if (reason.length < 3 || reason.length > REASON_MAX) { adminAlert(`اكتب السبب، من 3 إلى ${REASON_MAX} حرف.`); return; }
      if (await askOwnerFirst('commissionExempt', { targetId: id, orderKind: kind, note: reason }, `${what}.`)) return;
    }
    const answer = await send(`/admin/commission-exemptions/${kind}/${encodeURIComponent(id)}`, 'POST', { reason });
    refreshOrderWindows(answer.message);
  }

  async function undoExemption(kind, id, exemptionId, amount) {
    const what = `التراجع عن الإعفاء: بترجع عمولة ${shekels(amount)} على ${SIDES[kind === 'order' ? 'driver' : 'store']}`;
    if (await askOwnerFirst('commissionExemptUndo', { targetId: id, actionId: exemptionId }, `${what}.`)) return;
    if (!await adminConfirm(`${what}. متأكد؟`)) return;
    const answer = await send(`/admin/commission-exemptions/${kind}/${encodeURIComponent(id)}/undo`, 'POST', { exemptionId });
    refreshOrderWindows(answer.message);
  }

  // ---- «رجّعنا مصاري للزبون» ----

  /** The customer's file: its list, filled by loadCustomerRefunds. */
  function customerRefundsSection(id, name) {
    if (!adminCan('customerRefunds.view')) return '';
    return accountSection({
      key: 'refunds',
      icon: 'rotate-left',
      title: 'مبالغ رجّعناها إله',
      note: 'تسجيل بس: سويفورا ما بتحوّل مصاري من هون',
      fields: `<div class="customer-refunds" data-refunds-of="${escapeHtml(id)}"><p class="acct-notes-empty">جاري التحميل...</p></div>`,
      actions: [
        adminCan('customerRefunds.manage') ? accountActionButton('recordCustomerRefund', [id, name], 'سجّل مبلغ رجع إله', 'plus') : '',
      ],
    });
  }

  function refundRow(refund) {
    const about = refund.orderNumber ? ` · الطلب <bdi>${escapeHtml(refund.orderNumber)}</bdi>` : '';
    const state = refund.cancelledAt
      ? `<br><small>ملغي · ${when(refund.cancelledAt)}${refund.cancelledByName ? ` · ${escapeHtml(refund.cancelledByName)}` : ''}</small>`
      : adminCan('customerRefunds.manage') ? ` ${accountActionButton('cancelCustomerRefund', [refund.customerId, refund.id, refund.amount], 'انسجّل بالغلط', 'xmark')}` : '';
    return `<li class="customer-refund${refund.cancelledAt ? ' is-cancelled' : ''}"><strong>${shekels(refund.amount)}</strong> (${escapeHtml(refund.how)})${about} · ${when(refund.at)}${refund.byName ? ` · ${escapeHtml(refund.byName)}` : ''}<br>${escapeHtml(refund.reason)}${refund.told ? ' <small>(وصله إشعار)</small>' : ''}${state}</li>`;
  }

  /** Fills the list inside [container] (a file, or the whole page). */
  async function loadCustomerRefunds(container) {
    const box = container.querySelector('[data-refunds-of]');
    if (!box) return;
    try {
      const res = await adminFetch(`/admin/customer-refunds/${encodeURIComponent(box.dataset.refundsOf)}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error('load');
      if (!box.isConnected) return;
      box.innerHTML = data.refunds.length
        ? `<p>المجموع: <strong>${shekels(data.total)}</strong></p><ul class="customer-refund-list">${data.refunds.map(refundRow).join('')}</ul>`
        : '<p class="acct-notes-empty">ما رجّعناله إشي.</p>';
    } catch (_) {
      box.innerHTML = '<p class="acct-notes-empty error">ما قدرنا نحمّل القائمة. افتح الملف مرة ثانية.</p>';
    }
  }

  function refundSaid(customerId, message) {
    refreshOrderWindows(message);
    document.querySelectorAll('[data-refunds-of]').forEach((box) => {
      if (box.dataset.refundsOf === String(customerId)) loadCustomerRefunds(box.parentElement);
    });
  }

  /** From the order's window the order is known; from the file its number may be typed. */
  async function openCustomerRefund(customerId, name, orderKind = '', orderId = '', orderNumber = '') {
    const approval = adminAccount.isOwner ? null : await myApprovalFor('customerRefund', { targetId: customerId, actionId: orderId ? orderId.toUpperCase() : '' });
    const approved = approval?.status === 'approved' ? approval.details || {} : {};
    const typedNumber = approved.actionId && approved.actionId !== 'none' ? approved.actionId : '';
    const requestId = crypto.randomUUID();
    const options = Object.entries(PAY_VIA_LABELS)
      .map(([value, label]) => `<option value="${value}"${approved.payVia === value ? ' selected' : ''}>${label}</option>`).join('');
    const popup = openActionPopup('رجّعنا مصاري للزبون', `
      <form class="payment-code-form" novalidate>
        <p>${escapeHtml(name)}${orderNumber ? ` · الطلب <bdi>${escapeHtml(orderNumber)}</bdi>` : ''}</p>
        <p class="payment-code-hint">هاد تسجيل بس: رجّعله المبلغ إنت، وبينزل من صافي سويفورا بالتقارير.</p>
        <div class="form-group"><label for="refundAmount">المبلغ (شواكل كاملة)</label>
          <input id="refundAmount" name="amount" type="text" data-number inputmode="numeric" dir="ltr" autocomplete="off" maxlength="4" value="${escapeHtml(approved.amount ?? '')}"></div>
        <div class="form-group"><label for="refundVia">كيف رجّعته؟</label>
          <select id="refundVia" name="payVia"><option value="">اختار</option>${options}</select></div>
        ${orderId ? '' : `<div class="form-group"><label for="refundOrder">رقم الطلب (إذا في)</label>
          <input id="refundOrder" name="orderNumber" type="text" dir="ltr" autocomplete="off" maxlength="9" value="${escapeHtml(typedNumber)}"></div>`}
        <div class="form-group"><label for="refundReason">السبب</label>
          <textarea id="refundReason" name="reason" rows="2" maxlength="${REASON_MAX}" dir="auto">${escapeHtml(approved.note || '')}</textarea></div>
        <label class="checkbox-line"><input type="checkbox" name="tellCustomer"${approved.mode === 'tell' ? ' checked' : ''}> ابعت إشعار للزبون إنه المبلغ رجعله</label>
        <p class="form-error" role="alert"></p>
        <button type="submit" class="action-btn payment-code-submit"><i class="fas fa-check" aria-hidden="true"></i> سجّل</button>
      </form>`);
    const form = popup.content.querySelector('form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const error = form.querySelector('.form-error');
      const value = (field) => String(form.elements[field]?.value || '').replace(/\s+/g, ' ').trim();
      const body = {
        amount: Number(value('amount')), payVia: value('payVia'), reason: value('reason'), tellCustomer: form.elements.tellCustomer.checked,
        ...(orderId ? { orderKind, orderId } : { orderNumber: value('orderNumber') }),
      };
      const missing = (!Number.isInteger(body.amount) || body.amount < 1) ? 'اكتب المبلغ شواكل كاملة.'
        : !body.payVia ? 'اختار كيف رجّعت المبلغ.' : body.reason.length < 3 ? 'اكتب السبب.' : '';
      error.textContent = missing;
      if (missing) return;
      const { reason, ...rest } = body;
      const key = (orderId || body.orderNumber.replace(/^#/, '')).toUpperCase();
      if (await askOwnerFirst('customerRefund', { ...rest, targetId: customerId, note: reason, actionId: key || 'none' }, `تسجيل إنه رجع ${shekels(body.amount)} للزبون ${name}.`)) return;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      const save = (confirmed) => send(`/admin/customer-refunds/${encodeURIComponent(customerId)}`, 'POST', { ...body, requestId, confirmed });
      let answer = await save(false);
      if (['ABOVE_TOTAL', 'ALREADY_GIVEN'].includes(answer.code) && await adminConfirm(answer.message)) answer = await save(true);
      button.disabled = false;
      if (!answer.ok) { error.textContent = answer.message; return; }
      popup.close();
      refundSaid(customerId, answer.message);
    });
  }

  async function cancelRefund(customerId, id, amount) {
    const what = `إلغاء تسجيل ${shekels(amount)}: بيضل بالقائمة وعليه «ملغي»، وما بينحسب بالتقارير`;
    if (await askOwnerFirst('customerRefundCancel', { targetId: customerId, actionId: id }, `${what}.`)) return;
    if (!await adminConfirm(`${what}. متأكد؟`)) return;
    const answer = await send(`/admin/customer-refunds/${encodeURIComponent(customerId)}/${encodeURIComponent(id)}/cancel`, 'POST');
    refundSaid(customerId, answer.message);
  }

  Object.assign(window, {
    codeLockPart,
    customerRefundsSection,
    loadCustomerRefunds,
    orderMoneyExtras,
    ownCommissionButton,
    ownCommissionField,
    storePaymentUndoPart,
    moneyExtraActions: {
      undoStorePayment, unlockCode, openOwnCommission, exemptOrder, undoExemption, openCustomerRefund, cancelRefund,
    },
  });
}());
