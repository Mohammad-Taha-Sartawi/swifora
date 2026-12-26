// «باسم مين بترد» above each support conversation, for the owner only (the
// owner, 2026-12-21; it replaced «اسمك بمحادثات الدعم» in حسابي):
//   موظفات         a name by turn, one per conversation, kept until «تم الحل»;
//   المدير          «المدير · فريق سويفورا»;
//   ذكاء اصطناعي    «ميرنا · مساعدة ذكاء اصطناعي».
// The names are the owner's, on the page «أسماء الدعم».
// The server: routes/chat.js /admin/voice/:userId, services/supportVoice.js.
// Staff accounts don't see it: their lines carry their own name.
// The same boxes above the reply in a user's file, tab «الدعم» (the owner,
// 2026-12-21: account-page.js calls renderSupportVoiceIn); the voice is the
// conversation's, so both places show and change the same one.
// Uses main.js: adminFetch, supportSignatureText, activeChatUserId.
(function supportVoice() {
  const CHOICES = [
    { mode: 'staff', label: 'موظفات' },
    { mode: 'manager', label: 'المدير' },
    { mode: 'ai', label: 'ذكاء اصطناعي' },
  ];

  // [isCurrent]: whether the box still shows this user (the support page
  // may have moved to another conversation, the file may have closed).
  function draw(box, userId, voice, isCurrent) {
    box.replaceChildren();
    const title = document.createElement('span');
    title.className = 'chat-voice-title';
    title.textContent = 'باسم مين بترد:';

    const choices = document.createElement('div');
    choices.className = 'signup-message-choices chat-voice-choices';
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'باسم مين بترد');
    CHOICES.forEach(({ mode, label }) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'signup-message-choice';
      chip.dataset.voice = mode;
      chip.textContent = mode === 'staff' && voice.staffName ? `${label} · ${voice.staffName}` : label;
      chip.setAttribute('aria-pressed', String(voice.mode === mode));
      chip.addEventListener('click', () => {
        if (voice.mode !== mode) choose(box, userId, mode, isCurrent);
      });
      choices.append(chip);
    });

    const note = document.createElement('p');
    note.className = 'chat-voice-note';
    note.setAttribute('role', 'status');
    note.textContent = `ردودك بتطلع للمستخدم: «${supportSignatureText(voice.signature)}»`;
    box.append(title, choices, note);
  }

  function failed(box, text) {
    let note = box.querySelector('.chat-voice-note');
    if (!note) {
      note = document.createElement('p');
      note.className = 'chat-voice-note';
      note.setAttribute('role', 'status');
      box.append(note);
    }
    note.textContent = text;
  }

  async function choose(box, userId, mode, isCurrent) {
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const res = await adminFetch(`/api/chat/admin/voice/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!isCurrent()) return;
      if (!data.success) {
        failed(box, data.message || 'ما قدرنا نغيّره.');
        return;
      }
      draw(box, userId, data, isCurrent);
    } catch (_) {
      failed(box, 'ما قدرنا نغيّره. جرّب كمان مرة.');
    } finally {
      box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  async function load(box, userId, isCurrent) {
    if (!box || !userId || String(userId).startsWith('contact:')) return;
    try {
      const res = await adminFetch(`/api/chat/admin/voice/${encodeURIComponent(userId)}`);
      const data = await res.json();
      if (!isCurrent() || !data.success) return;
      draw(box, userId, data, isCurrent);
    } catch (_) {
      failed(box, 'ما قدرنا نحمّل باسم مين بترد.');
    }
  }

  window.renderSupportVoice = function renderSupportVoice(userId) {
    return load(document.getElementById('chatVoice'), userId, () => userId === activeChatUserId);
  };

  // A user's file, tab «الدعم»: [box] above its reply box.
  window.renderSupportVoiceIn = function renderSupportVoiceIn(box, userId) {
    return load(box, userId, () => box.isConnected);
  };
}());
