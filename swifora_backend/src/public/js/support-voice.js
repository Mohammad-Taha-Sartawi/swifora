// «باسم مين بترد» above each support conversation, for the owner only (the
// owner, 2026-12-21; it replaced «اسمك بمحادثات الدعم» in حسابي):
//   موظفات         a name by turn (ريم، لانا، دانة، شهيناز، جنى), one per
//                  conversation, kept until «تم الحل»;
//   المدير          «المدير · فريق سويفورا»;
//   ذكاء اصطناعي    «ميرنا · مساعدة ذكاء اصطناعي».
// The server: routes/chat.js /admin/voice/:userId, services/supportVoice.js.
// Staff accounts don't see it: their lines carry their own name.
// Uses main.js: adminFetch, supportSignatureText, activeChatUserId.
(function supportVoice() {
  const CHOICES = [
    { mode: 'staff', label: 'موظفات' },
    { mode: 'manager', label: 'المدير' },
    { mode: 'ai', label: 'ذكاء اصطناعي' },
  ];

  function draw(box, userId, voice) {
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
        if (voice.mode !== mode) choose(box, userId, mode);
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

  async function choose(box, userId, mode) {
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const res = await adminFetch(`/api/chat/admin/voice/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (userId !== activeChatUserId) return;
      if (!data.success) {
        failed(box, data.message || 'تعذّر التغيير.');
        return;
      }
      draw(box, userId, data);
    } catch (_) {
      failed(box, 'تعذّر التغيير. جرّب كمان مرة.');
    } finally {
      box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  window.renderSupportVoice = async function renderSupportVoice(userId) {
    const box = document.getElementById('chatVoice');
    if (!box || !userId || String(userId).startsWith('contact:')) return;
    try {
      const res = await adminFetch(`/api/chat/admin/voice/${encodeURIComponent(userId)}`);
      const data = await res.json();
      if (userId !== activeChatUserId || !data.success) return;
      draw(box, userId, data);
    } catch (_) {
      failed(box, 'تعذّر تحميل باسم مين بترد.');
    }
  };
}());
