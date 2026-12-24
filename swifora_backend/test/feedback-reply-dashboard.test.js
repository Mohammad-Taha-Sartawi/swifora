'use strict';

// The answer to a suggestion, in the dashboard (public/js/feedback-reply.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { openPage } = require('./pageDom');

function feedbackPage(answers) {
  const drawn = [];
  const page = openPage({
    files: ['feedback-reply.js'],
    ids: ['feedbackDetailModal'],
    answers,
    globals: {
      feedbackById: new Map(),
      renderFeedbackDetail: (item) => drawn.push(item.id),
      loadFeedback() {},
      loadDashboardStats() {},
      formatDisplayDateTime: (value) => String(value),
      accountActionButton: (action, args, label) => `[${action}(${args.join(',')}):${label}]`,
      escapeHtml: (value) => String(value ?? '').replace(/</g, '&lt;'),
    },
  });
  page.elements.feedbackDetailModal.classList.add('show');
  return { page, drawn, html: (item) => page.context.feedbackReplyHtml({ id: 'f1', canReply: true, reply: null, ...item }) };
}

test('no answer yet, one there is, and a writer whose account is gone', () => {
  const { html } = feedbackPage(async () => ({ body: {} }));
  assert.match(html({}), /ابعت الرد/);
  assert.match(html({}), /sendFeedbackReply\(f1,0\)/);
  const answered = html({ reply: { text: '<b>شكراً</b>', byName: 'لينا', at: 'اليوم', firstAt: 'مبارح', version: 2 } });
  assert.match(answered, /&lt;b>شكراً/);
  assert.match(answered, /لينا · اليوم · معدّل \(أول رد مبارح\)/);
  assert.match(answered, /بياخد محل الرد القديم/);
  assert.match(answered, /sendFeedbackReply\(f1,2\):احفظ التعديل/);
  const gone = html({ canReply: false });
  assert.match(gone, /حساب صاحب الاقتراح محذوف/);
  assert.doesNotMatch(gone, /textarea|sendFeedbackReply/);
});

test('what was typed stays when the window is drawn again; one press, one answer', async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const { page, drawn, html } = feedbackPage(async () => { await waiting; return { status: 409, body: { success: false, message: 'في رد قبلك.', item: { id: 'f1' } } }; });
  const box = Object.assign(page.document.createElement('textarea'), { id: 'feedbackReplyText', value: 'نص لسا بينكتب' });
  box.dataset.feedback = 'f1';
  page.document.body.append(box);
  assert.match(html({}), /نص لسا بينكتب/);
  assert.doesNotMatch(html({ id: 'f2' }), /نص لسا بينكتب/);
  const both = [page.context.saveFeedbackReply('f1', '0'), page.context.saveFeedbackReply('f1', '0')];
  release();
  await Promise.all(both);
  assert.deepEqual(page.asked, [{ url: '/admin/feedback/f1/reply', method: 'PUT', body: { text: 'نص لسا بينكتب', seen: 0 } }]);
  assert.deepEqual([drawn, page.said], [['f1'], ['في رد قبلك.']]);
});
