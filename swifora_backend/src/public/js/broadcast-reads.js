// «قرأها 40 من 62» beside a group message, and who did not read it yet (the
// owner, 2026-12-24; services/broadcastReads.js). Uses main.js: adminFetch,
// escapeHtml, adminActionCapability, showPopup.

/** What is known of who read [message], in words that promise no more. */
function broadcastReadsHtml(target, message) {
  const reads = message.reads || { state: 'unknown' };
  if (reads.state === 'unknown') return '<p class="archive-state">انبعتت قبل ما نصير نعدّ مين قرأ.</p>';
  if (reads.state === 'atLeast') {
    return `<p class="archive-state"><strong>${escapeHtml(reads.read)}</strong> كبسوا «تم» لحد هلأ. انبعتت قبل ما نصير نعدّ، فممكن اللي قرأوها أكثر.</p>`;
  }
  if (!reads.total) return '';
  const everyone = reads.read >= reads.total;
  const words = `قرأها <strong>${escapeHtml(reads.read)}</strong> من <strong>${escapeHtml(reads.total)}</strong>`;
  if (everyone) return `<p class="archive-state">${words}</p>`;
  return `<button type="button" class="archive-reads" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="showBroadcastUnread" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(target)}" data-admin-arg-2="${escapeHtml(message._id)}">${words} · شوف مين لسا <i class="fas fa-chevron-left" aria-hidden="true"></i></button>`;
}

function unreadRow(person) {
  const row = document.createElement('li');
  const name = document.createElement('strong');
  name.textContent = person.name || 'بدون اسم';
  const rest = document.createElement('small');
  rest.textContent = [person.publicId && `ID ${person.publicId}`, person.place, person.frozen && 'حسابه مجمّد، ما بيقدر يفتح التطبيق'].filter(Boolean).join(' · ');
  row.append(name, rest);
  return row;
}

/** The window of who did not read it yet: a search, and more of them by a press. */
function openBroadcastUnread(target, id) {
  const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
  document.getElementById('listModalTitle').textContent = 'لسا ما قرأوها';
  const said = document.getElementById('listModalSub');
  const search = make('input', 'text-search', '');
  search.type = 'search';
  search.placeholder = 'ابحث بالاسم أو ID أو الرقم';
  search.setAttribute('aria-label', 'ابحث بين اللي ما قرأوها');
  const list = make('ul', 'broadcast-unread', '');
  const more = make('button', 'staff-btn', 'كمان');
  more.type = 'button';
  const note = make('p', 'broadcast-edit-note', 'قرأها يعني كبس «تم» على الرسالة، أو فتحها من الإشعارات. اللي مسح إشعاراته كلها بدون ما يفتحها بيضل هون.');
  let page = 0;
  let asked = 0;

  async function load(next) {
    asked += 1;
    const mine = asked;
    more.disabled = true;
    try {
      const query = new URLSearchParams({ page: String(next), q: search.value.trim() });
      const res = await adminFetch(`/admin/broadcast/${encodeURIComponent(target)}/messages/${encodeURIComponent(id)}/unread?${query}`);
      const data = await res.json();
      // Something else was typed meanwhile: its answer is coming.
      if (mine !== asked) return;
      if (!res.ok) throw new Error(data.message || '');
      page = next;
      const rows = data.people.map(unreadRow);
      if (next === 1) list.replaceChildren(...rows);
      else list.append(...rows);
      said.textContent = data.total ? `عددهم ${data.total}` : 'ما في حدا.';
      more.hidden = page >= data.pages;
    } catch (error) {
      if (mine === asked) said.textContent = error.message || 'ما قدرنا نحمّل القائمة. جرّب كمان مرة.';
    } finally {
      more.disabled = false;
    }
  }

  search.addEventListener('input', () => load(1));
  more.addEventListener('click', () => load(page + 1));
  more.hidden = true;
  said.textContent = 'جاري التحميل...';
  document.getElementById('listModalContent').replaceChildren(note, search, list, more);
  showPopup(document.getElementById('listModal'));
  return load(1);
}
