// «حدّد على الخريطة»: a store's place by pressing the map, in the form that
// edits a store and the one that adds it. What is chosen is written in the
// form's own place box as «31.90380, 35.20340», so the form saves it as it
// always did and the server checks it (services/storeFields.js).
// Uses main.js: adminAreasByGovernorate, adminPlacePoints, adminPlaceBounds,
// storeLocationPoint; order-window.js: openActionPopup; order-map.js.
(function storePlaceMap() {
  const FORMS = Object.freeze({
    storeEditPlaceMap: { place: 'storeEditLocation', governorate: 'storeEditGovernorate', area: 'storeEditArea', note: 'storeEditLocationNote' },
    addStorePlaceMap: { place: 'addStoreLocation', governorate: 'storeGovernorateSelect', area: 'storeAreaSelect', note: 'addStoreLocationNote' },
  });
  // Nothing chosen in the form yet: the middle of the West Bank.
  const FAR_VIEW = Object.freeze({ center: { lat: 31.95, lng: 35.2 }, zoom: 9 });
  const field = (id) => document.getElementById(id);
  const numbers = ({ lat, lng }) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  /** The point of [text] as numbers, or null. */
  function pointIn(text) {
    const point = storeLocationPoint(text);
    return point && { lat: Number(point.lat), lng: Number(point.lng) };
  }

  /** Where the map starts with no pin: the chosen town, or its governorate. */
  function startOf({ governorate, area }) {
    const name = field(governorate).value;
    const [town, whole] = [adminPlacePoints[`${name}|${field(area).value}`], adminPlacePoints[`${name}|${name}`]];
    if (town) return { center: town, zoom: 15 };
    return whole ? { center: whole, zoom: 12 } : FAR_VIEW;
  }

  function insidePalestine({ lat, lng }) {
    const { minLat, maxLat, minLng, maxLng } = adminPlaceBounds;
    return lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
  }

  function openMap(button, form) {
    const box = field(form.place);
    let place = pointIn(box.value) || pointIn(box.dataset.now);
    const popup = openActionPopup('مكان المتجر على الخريطة', `
      <p class="order-window-note">اكبس على مكان المتجر لينحط الدبوس. لتغيّره اسحب الدبوس أو اكبس مكان ثاني.</p>
      <div class="store-place-map" role="application" aria-label="خريطة: اكبس لتحط الدبوس، أو حرّكه بالأسهم"></div>
      <p class="order-window-note" data-place-text role="status"></p>
      <button type="button" class="action-btn info" data-place-use disabled><i class="fas fa-check" aria-hidden="true"></i> هاد مكان المتجر</button>`);
    const text = popup.content.querySelector('[data-place-text]');
    const use = popup.content.querySelector('[data-place-use]');

    function show() {
      map.show(place ? [{ ...place, kind: 'pickup', icon: 'store', label: 'مكان المتجر' }] : [], startOf(form));
      const inside = Boolean(place) && insidePalestine(place);
      use.disabled = !inside;
      text.classList.toggle('warn', Boolean(place) && !inside);
      text.textContent = !place ? 'لسا ما حطيت الدبوس.'
        : (inside ? `المكان: \u2066${numbers(place)}\u2069` : 'هالمكان برّا فلسطين. حط الدبوس على مكان المتجر.');
    }
    const map = window.createOrderMap(popup.content.querySelector('.store-place-map'), {
      onPick(next) { place = next; show(); },
      onUnavailable() {
        text.classList.add('warn');
        text.textContent = 'صورة الخريطة ما فتحت. تأكد من الإنترنت، أو سكّر والصق رابط المكان.';
      },
    });
    use.addEventListener('click', () => {
      box.value = numbers(place);
      // As if typed: the form knows it has something to save.
      box.dispatchEvent(new Event('input', { bubbles: true }));
      const note = field(form.note);
      note.textContent = 'انكتب المكان اللي اخترته. احفظ ليثبت.';
      note.classList.remove('field-note-error');
      note.hidden = false;
      popup.close();
      // Not the box: on a phone that opens the keyboard over the form.
      field(button).focus();
    });
    show();
  }

  for (const [id, form] of Object.entries(FORMS)) {
    field(id)?.addEventListener('click', async () => {
      await ensureAdminAreasLoaded();
      openMap(id, form);
    });
    field(form.place)?.addEventListener('input', () => { field(form.note).hidden = true; });
  }
}());
