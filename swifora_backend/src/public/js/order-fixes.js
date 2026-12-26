// What the team puts right in the order window (the owner, 2026-12-24): a
// code that locked after wrong tries is opened, or its owner gets a new one.
// The digits never come to the dashboard. An abusive message is taken out of
// the order's chat. An order that ended by mistake is put back within a day.
// The server: routes/adminOrderFixes.js. Drawn by
// js/order-window.js and main.js (the chats); who may press is the server's
// word (adminFetch offers to ask the owner). Putting an order back asks him
// each time, so only who may ask for it has its button.
// Uses main.js: adminCan, adminFetch, adminConfirm, adminPrompt, adminAlert, askOwnerFirst,
// escapeHtml, formatDisplayDateTime, viewStoreOrderChat; order-window.js:
// orderWindowDone.

/** A line for each code in use now, with what can be done to it. */
function orderCodesHtml(file) {
  if (!file.codes?.length) return '';
  const button = (code, work, icon, label) => `<button type="button" class="action-btn" data-order-code="${escapeHtml(code.which)}" data-code-work="${work}" data-code-order="${escapeHtml(file.orderId)}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(label)}</button>`;
  return file.codes.map((code) => `<div class="order-code${code.lockedUntil ? ' is-locked' : ''}">
      <p class="order-window-note${code.lockedUntil ? ' warn' : ''}" data-help-part="order-codes"><i class="fas fa-${code.lockedUntil ? 'lock' : 'key'}" aria-hidden="true"></i> ${escapeHtml(code.name)}: ${code.lockedUntil
    ? `مقفول لحد ${escapeHtml(formatDisplayDateTime(code.lockedUntil))}، لأنه السائق كتبه غلط كذا مرة.`
    : 'شغّال.'}</p>
      <div class="order-window-actions">${code.lockedUntil ? button(code, 'unlock', 'lock-open', 'فك القفل') : ''}${button(code, 'renew', 'key', `ابعت ${code.to} رمز جديد`)}</div>
    </div>`).join('');
}

/** «رجّع الطلب», for a day after its end, for who may ask for it. */
function orderUndoHtml({ undo }) {
  if (!undo || !adminCan('orders.undo')) return '';
  return `<div class="order-window-actions"><button type="button" class="action-btn warning" data-order-undo="${escapeHtml(undo.id)}" data-undo-kind="${escapeHtml(undo.kind)}"><i class="fas fa-rotate-left" aria-hidden="true"></i> ${undo.undone === 'completed' ? 'اكتمل بالغلط؟ رجّعه' : 'انلغى بالغلط؟ رجّعه'}</button></div>`;
}

/** Under a message of a chat: «احذفها», or who took it out, when and why. */
function chatRemovalHtml(kind, orderId, message) {
  if (message.removedAt) {
    return `<p class="order-window-note warn"><i class="fas fa-eye-slash" aria-hidden="true"></i> محذوفة من عند الطرفين، وبتشوفوها إنتو بس. حذفها ${escapeHtml(message.removedByName || 'الفريق')} · ${escapeHtml(formatDisplayDateTime(message.removedAt))} · السبب: ${escapeHtml(message.removedReason)}</p>`;
  }
  return `<button type="button" class="order-action-btn cancel" data-remove-message="${escapeHtml(String(message.id))}" data-chat-kind="${escapeHtml(kind)}" data-chat-order="${escapeHtml(String(orderId))}"><i class="fas fa-trash" aria-hidden="true"></i> احذفها</button>`;
}

(function orderFixes() {
  const QUESTIONS = {
    unlock: 'السائق رح يقدر يكتب نفس الرمز من جديد. نفك القفل؟',
    renew: 'الرمز القديم رح يوقف فوراً، وصاحبه بيشوف الجديد بتطبيقه. نبعت رمز جديد؟',
  };

  async function workOnCode(button) {
    const { orderCode, codeWork, codeOrder } = button.dataset;
    if (!await adminConfirm(QUESTIONS[codeWork])) return;
    button.disabled = true;
    try {
      const res = await adminFetch(`/admin/orders/${encodeURIComponent(codeOrder)}/codes/${encodeURIComponent(orderCode)}/${codeWork}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      window.orderWindowDone(codeOrder, data.message || data.error || 'ما زبطت. جرّب مرة ثانية.');
    } catch (_) {
      adminAlert('ما في اتصال. حدّث النافذة وشوف شو صار قبل ما تعيد.');
    } finally {
      button.disabled = false;
    }
  }

  // What will happen is read first and shown; the server then does that, or nothing.
  async function undoEnd(button) {
    const { orderUndo: id, undoKind: kind } = button.dataset;
    const url = `${kind === 'order' ? '/admin/orders' : '/admin/stores/orders'}/${encodeURIComponent(id)}/undo`;
    button.disabled = true;
    try {
      const read = await adminFetch(url);
      const { plan, message, error } = await read.json().catch(() => ({}));
      if (!plan) {
        adminAlert(message || error || 'ما قدرنا نعرف إذا بينفع يرجع الطلب. جرّب مرة ثانية.');
        return;
      }
      const what = plan.notes.join('\n');
      const match = { targetId: id, mode: plan.undone, actionId: plan.key };
      if (await askOwnerFirst(kind === 'order' ? 'orderUndo' : 'storeOrderUndo', match, what)) return;
      const reason = await adminPrompt(`${what}\nبيوصل خبر لكل واحد على الطلب.\nاكتب ليش بدك ترجّعه:`);
      if (reason === null || reason === undefined) return;
      const res = await adminFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: plan.key, reason: String(reason).trim() }),
      });
      const data = await res.json().catch(() => ({}));
      window.orderWindowDone(id, data.message || data.error || 'ما رجع الطلب. جرّب مرة ثانية.');
    } catch (_) {
      adminAlert('ما في اتصال. حدّث النافذة وشوف شو صار قبل ما تعيد.');
    } finally {
      button.disabled = false;
    }
  }

  async function removeMessage(button) {
    const { removeMessage: messageId, chatKind, chatOrder } = button.dataset;
    const reason = await adminPrompt('الرسالة بتختفي من عند الطرفين وما بترجع، وبتضل نسخة منها هون للفريق.\nليش بدك تحذفها؟');
    if (reason === null || reason === undefined) return;
    button.disabled = true;
    try {
      const base = chatKind === 'order' ? '/admin/orders' : '/admin/stores/orders';
      const res = await adminFetch(`${base}/${encodeURIComponent(chatOrder)}/chat/${encodeURIComponent(messageId)}/remove`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: String(reason).trim() }),
      });
      const data = await res.json().catch(() => ({}));
      const message = data.message || data.error || 'ما انحذفت الرسالة. جرّب مرة ثانية.';
      if (chatKind === 'order') window.orderWindowDone(chatOrder, message);
      else {
        adminAlert(message);
        viewStoreOrderChat(chatOrder);
      }
    } catch (_) {
      adminAlert('ما في اتصال. افتح المحادثة من جديد وشوف إذا انحذفت.');
    } finally {
      button.disabled = false;
    }
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const code = target?.closest('[data-order-code]');
    if (code) workOnCode(code);
    const ended = target?.closest('[data-order-undo]');
    if (ended) undoEnd(ended);
    const message = target?.closest('[data-remove-message]');
    if (message) removeMessage(message);
  });
}());
