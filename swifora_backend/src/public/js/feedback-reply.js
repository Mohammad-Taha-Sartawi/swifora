// The answer to a suggestion, in its window (the owner, 2026-12-24;
// services/feedbackReplies.js). Uses main.js: adminFetch, adminCan,
// adminAlert, escapeHtml, accountActionButton, formatDisplayDateTime,
// feedbackById, renderFeedbackDetail, loadFeedback, loadDashboardStats.
const FEEDBACK_REPLY_MAX = 1000;

/** The answer there is, and where to write or correct one. */
function feedbackReplyHtml(item) {
  const reply = item.reply;
  const said = reply
    ? `<div class="feedback-reply"><strong>ردّ فريقنا</strong><div class="feedback-reply-text">${escapeHtml(reply.text)}</div><small>${escapeHtml(reply.byName || '')} · ${escapeHtml(formatDisplayDateTime(reply.at))}${reply.version > 1 ? ` · معدّل (أول رد ${escapeHtml(formatDisplayDateTime(reply.firstAt))})` : ''}</small></div>`
    : '';
  if (!item.canReply) return `${said}<p class="feedback-hint">حساب صاحب الاقتراح محذوف، فما بينفع نرد عليه.</p>`;
  // The window is drawn again when something else changes: what was typed stays.
  const box = document.getElementById('feedbackReplyText');
  const draft = box?.dataset.feedback === item.id ? box.value : reply?.text || '';
  const hint = reply
    ? 'التعديل بياخد محل الرد القديم بإشعارات صاحبه، بدون رنّة. إذا مسحه أو ما عاد ظاهر عنده (صار قديم)، بيوصله من جديد مع رنّة.'
    : 'بيوصله كإشعار بالتطبيق وعلى الجوال، وفيه الرد كامل. ما بيقدر يرد عليه. إذا بدك محادثة، افتحها من الدعم.';
  // In a form, so closing asks about what was typed (popup-close.js).
  return `${said}<form novalidate><label class="feedback-reply-form"><span>${reply ? 'عدّل الرد' : 'رد عليه'}</span><textarea id="feedbackReplyText" rows="4" maxlength="${FEEDBACK_REPLY_MAX}" data-feedback="${escapeHtml(item.id)}">${escapeHtml(draft)}</textarea></label><p class="feedback-hint">${hint}</p>${accountActionButton('sendFeedbackReply', [item.id, String(reply?.version || 0)], reply ? 'احفظ التعديل' : 'ابعت الرد', 'paper-plane', 'info')}</form>`;
}

let feedbackReplySending = false;

async function saveFeedbackReply(id, seen) {
  const box = document.getElementById('feedbackReplyText');
  const text = box?.value.trim() || '';
  if (!text) { adminAlert('اكتب الرد.'); return; }
  // One press, one answer.
  if (feedbackReplySending) return;
  feedbackReplySending = true;
  try {
    const res = await adminFetch(`/admin/feedback/${encodeURIComponent(id)}/reply`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, seen: Number(seen) }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.success) document.getElementById('feedbackDetailModal').dataset.dirty = '';
    if (data.item) {
      feedbackById.set(id, data.item);
      if (document.getElementById('feedbackDetailModal').classList.contains('show')) renderFeedbackDetail(data.item);
    }
    adminAlert(data.message || 'ما انبعت الرد. جرّب كمان مرة.');
    loadFeedback();
    loadDashboardStats();
  } catch (_) {
    adminAlert('ما في اتصال بالسيرفر، والنص لسا بالمربع. جرّب كمان مرة.');
  } finally {
    feedbackReplySending = false;
  }
}
