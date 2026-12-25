// «كل المحافظات» or some of them, in the form of a staff account (the owner
// only; services/staffPlaces.js). The list comes with the accounts
// (GET /admin/staff). Uses main.js: escapeHtml; used by staff.js and
// staff-templates.js.
const staffPlaces = (function staffPlacesForm() {
  const list = document.getElementById('staffPlacesList');
  const choices = [...document.querySelectorAll('input[name="staffPlaces"]')];
  let names = [];

  const some = () => choices.find((input) => input.value === 'some')?.checked === true;
  const ticked = () => [...list.querySelectorAll('input:checked')].map((input) => input.value);

  /** Shows [governorates]; none is all of them. */
  function show(governorates = []) {
    choices.forEach((input) => { input.checked = (input.value === 'some') === governorates.length > 0; });
    list.innerHTML = names.map((name) => `<label class="pick-option"><input type="checkbox" value="${escapeHtml(name)}"${governorates.includes(name) ? ' checked' : ''}><span>${escapeHtml(name)}</span></label>`).join('');
    list.hidden = governorates.length === 0;
  }

  /** What the form says: the governorates ([] for all), or null when «معيّنة» has none ticked. */
  function read() {
    if (!some()) return [];
    const chosen = ticked();
    return chosen.length ? chosen : null;
  }

  /** «نابلس، جنين», or «كل المحافظات». */
  const label = (governorates) => (governorates?.length ? governorates.join('، ') : 'كل المحافظات');

  choices.forEach((input) => input.addEventListener('change', () => { list.hidden = !some(); }));
  document.addEventListener('admin:staff-loaded', (event) => { names = event.detail.governorates || []; });

  return { label, read, show };
}());
