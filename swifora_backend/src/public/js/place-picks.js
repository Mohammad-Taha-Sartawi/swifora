// Choosing where something goes (the owner, 2026-12-24): a group message to
// one governorate or to villages and cities of it, and an ad in some
// governorates only. Nothing chosen is everywhere, as always.
// The server checks what is chosen (services/broadcastAudience.js,
// services/adPayload.js) and says what is wrong.
// Uses main.js: adminFetch, adminCan, escapeHtml, normalizeAreaSearch,
// broadcastCounts, loadBroadcastCounts, renderBroadcastAudience,
// BROADCAST_PAGES.
let pickableGovernorates = []; // [{ name, places: [{ key, name }] }]

/** The names of today; when they cannot be read, the last ones stay. */
async function loadPickableGovernorates() {
  try {
    const res = await adminFetch('/admin/broadcast/places');
    const data = await res.json();
    if (res.ok && Array.isArray(data.governorates)) pickableGovernorates = data.governorates;
  } catch (_) {
    // Everywhere can still be chosen; the lists come with the next opening.
  }
}

/** Ticks for [options] ({ key, name }), the [chosen] ones ticked. */
function pickOptionsHtml(options, chosen = []) {
  return options.map(({ key, name }) => `<label class="pick-option" data-pick-name="${escapeHtml(name)}"><input type="checkbox" value="${escapeHtml(key)}"${chosen.includes(key) ? ' checked' : ''}><span>${escapeHtml(name)}</span></label>`).join('');
}

const pickedIn = (box) => [...(box?.querySelectorAll('input[type="checkbox"]:checked') || [])].map((input) => input.value);

// ---- «وين؟» of a group message ----

const broadcastWhereBox = (target) => document.querySelector(`[data-broadcast-where="${target}"]`);

/** What is chosen: { governorate, areas }, or null for everywhere. */
function broadcastPlace(target) {
  const box = broadcastWhereBox(target);
  const governorate = box?.querySelector('select')?.value || '';
  return governorate ? { governorate, areas: pickedIn(box.querySelector('.pick-list')) } : null;
}

/** A staff member of some governorates did not choose which one yet: nothing goes to everybody from him. */
function broadcastPlaceMissing(target) {
  return adminAccount.governorates.length > 0 && !broadcastPlace(target);
}

/** « في نابلس: بيتا، حوارة», for the button and the question; '' for everywhere. */
function broadcastPlaceText(target) {
  const place = broadcastPlace(target);
  if (!place) return '';
  if (place.areas.length === 0) return ` في محافظة ${place.governorate}`;
  const known = pickableGovernorates.find((row) => row.name === place.governorate)?.places || [];
  const names = place.areas.map((key) => known.find((item) => item.key === key)?.name || key);
  return ` في ${place.governorate}: ${names.join('، ')}`;
}

/** The chosen place as the counts' address has it. */
function broadcastPlaceQuery(target) {
  const place = broadcastPlace(target);
  if (!place) return '';
  return `?${new URLSearchParams([['governorate', place.governorate], ...place.areas.map((area) => ['area', area])])}`;
}

function drawBroadcastPlaces(box) {
  const governorate = box.querySelector('select').value;
  const places = pickableGovernorates.find((row) => row.name === governorate)?.places || [];
  box.querySelector('[data-where-places]').hidden = !governorate;
  box.querySelector('.pick-search').value = '';
  box.querySelector('.pick-list').innerHTML = pickOptionsHtml(places);
  sayBroadcastPlaces(box);
}

function sayBroadcastPlaces(box) {
  const count = pickedIn(box.querySelector('.pick-list')).length;
  box.querySelector('[data-where-said]').textContent = count
    ? `اخترت ${count} من القرى والمدن.`
    : 'بدون اختيار: المحافظة كلها. أو اختر قرى ومدن منها.';
}

function placeChosen(box) {
  const target = box.dataset.broadcastWhere;
  sayBroadcastPlaces(box);
  // The numbers on the screen are of the place before.
  delete broadcastCounts[target];
  renderBroadcastAudience(target);
  if (adminCan('broadcast.view')) loadBroadcastCounts(target);
}

async function openBroadcastWhere(target) {
  const box = broadcastWhereBox(target);
  if (!box) return;
  await loadPickableGovernorates();
  const select = box.querySelector('select');
  // Opened again with something chosen: it stays.
  if (select.value) return;
  // A staff member of some governorates writes to one of them.
  const everywhere = adminAccount.governorates.length ? '— اختر محافظة —' : 'كل المحافظات';
  select.innerHTML = `<option value="">${everywhere}</option>${pickableGovernorates.map((row) => `<option value="${escapeHtml(row.name)}">${escapeHtml(row.name)}</option>`).join('')}`;
  if (adminAccount.governorates.length !== 1) return;
  [select.value] = adminAccount.governorates;
  select.dispatchEvent(new Event('change'));
}

document.querySelectorAll('[data-broadcast-where]').forEach((box) => {
  box.querySelector('select').addEventListener('change', () => {
    drawBroadcastPlaces(box);
    placeChosen(box);
  });
  box.querySelector('.pick-list').addEventListener('change', () => placeChosen(box));
  box.querySelector('.pick-search').addEventListener('input', (event) => {
    const query = normalizeAreaSearch(event.target.value);
    box.querySelectorAll('.pick-option').forEach((option) => {
      option.hidden = Boolean(query) && !normalizeAreaSearch(option.dataset.pickName).includes(query);
    });
  });
});

// ---- «وين بيظهر؟» of an ad ----

const adWhere = () => document.getElementById('adWhere');
const adWhereList = () => document.getElementById('adGovernorates');

/** What the form says: '' for everywhere, or null when «معيّنة» has none ticked. */
function adGovernoratesFromForm() {
  if (adWhere()?.value !== 'some') return '';
  const chosen = pickedIn(adWhereList());
  return chosen.length ? chosen.join('، ') : null;
}

function setAdGovernorates(chosen = []) {
  if (!adWhere()) return;
  adWhere().value = chosen.length ? 'some' : '';
  adWhereList().hidden = chosen.length === 0;
  // The ad's own ones first, should the list not have come.
  const names = pickableGovernorates.length ? pickableGovernorates.map((row) => row.name) : chosen;
  adWhereList().innerHTML = pickOptionsHtml(names.map((name) => ({ key: name, name })), chosen);
}

/** «كل المحافظات» or «نابلس، جنين», in the ads list. */
function adGovernoratesLabel(governorates) {
  return governorates?.length ? governorates.join('، ') : 'كل المحافظات';
}

adWhere()?.addEventListener('change', async () => {
  const some = adWhere().value === 'some';
  if (some && !adWhereList().childElementCount) {
    await loadPickableGovernorates();
    setAdGovernorates();
    adWhere().value = 'some';
  }
  adWhereList().hidden = !some;
});

document.addEventListener('admin:page-open', (event) => {
  const target = BROADCAST_PAGES[event.detail?.page];
  if (target) openBroadcastWhere(target);
  if (event.detail?.page === 'ads') loadPickableGovernorates();
});
