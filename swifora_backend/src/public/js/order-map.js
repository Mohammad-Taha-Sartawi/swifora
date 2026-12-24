// A small map of our own for the order window (js/order-window.js): street
// tiles as in the app (OpenStreetMap), markers, dragging, + and −. No
// library. Tile pictures come from tile.openstreetmap.org, which refuses a
// request that does not say what site it is for: hence referrerpolicy on
// each one (the dashboard itself sends no referrer elsewhere).
(function orderMap() {
  const TILE = 256;
  const MIN_ZOOM = 8;
  const MAX_ZOOM = 18;
  // The outermost points stay this far from the edges.
  const PADDING = 46;

  /** A place on the world picture at [zoom], in pixels (Web Mercator). */
  function project({ lat, lng }, zoom) {
    const size = TILE * 2 ** zoom;
    const sin = Math.sin((lat * Math.PI) / 180);
    return {
      x: ((lng + 180) / 360) * size,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
    };
  }

  function unproject({ x, y }, zoom) {
    const size = TILE * 2 ** zoom;
    return {
      lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI,
      lng: (x / size) * 360 - 180,
    };
  }

  /** The closest view that shows every point: { center, zoom }. */
  function fitView(points, width, height) {
    for (let zoom = 16; zoom >= MIN_ZOOM; zoom -= 1) {
      const all = points.map((point) => project(point, zoom));
      const xs = all.map((point) => point.x);
      const ys = all.map((point) => point.y);
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (zoom === MIN_ZOOM || (right - left <= width - 2 * PADDING && bottom - top <= height - 2 * PADDING)) {
        return { zoom, center: unproject({ x: (left + right) / 2, y: (top + bottom) / 2 }, zoom) };
      }
    }
    return null;
  }

  /** The tiles that cover the box: [{ x, y, left, top }]. */
  function visibleTiles(center, zoom, width, height) {
    const middle = project(center, zoom);
    const [left, top] = [middle.x - width / 2, middle.y - height / 2];
    const count = 2 ** zoom;
    const tiles = [];
    for (let y = Math.floor(top / TILE); y * TILE < top + height; y += 1) {
      if (y < 0 || y >= count) continue;
      for (let x = Math.floor(left / TILE); x * TILE < left + width; x += 1) {
        if (x < 0 || x >= count) continue;
        tiles.push({ x, y, left: Math.round(x * TILE - left), top: Math.round(y * TILE - top) });
      }
    }
    return tiles;
  }

  function element(tag, className, parent) {
    const node = document.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  }

  /**
   * Draws a map in [box]. Returns { show(markers) }, each marker
   * { lat, lng, kind, icon, label }: the first call fits them all, later
   * ones only move them. [onUnavailable] when no tile could be loaded.
   */
  function createOrderMap(box, { onUnavailable = () => {} } = {}) {
    box.classList.add('order-map');
    box.replaceChildren();
    const tileLayer = element('div', 'order-map-tiles', box);
    const markerLayer = element('div', 'order-map-markers', box);
    const controls = element('div', 'order-map-zoom', box);
    const credit = element('a', 'order-map-credit', box);
    credit.href = 'https://www.openstreetmap.org/copyright';
    credit.target = '_blank';
    credit.rel = 'noopener noreferrer';
    credit.textContent = '© OpenStreetMap contributors';

    let view = null;
    let markers = [];
    let loaded = 0;
    let failed = 0;
    const tiles = new Map();

    function drawTiles(width, height) {
      const wanted = new Map(visibleTiles(view.center, view.zoom, width, height)
        .map((tile) => [`${view.zoom}/${tile.x}/${tile.y}`, tile]));
      tiles.forEach((image, key) => {
        if (wanted.has(key)) return;
        image.remove();
        tiles.delete(key);
      });
      wanted.forEach((tile, key) => {
        let image = tiles.get(key);
        if (!image) {
          image = document.createElement('img');
          image.className = 'order-map-tile';
          image.alt = '';
          image.draggable = false;
          image.referrerPolicy = 'strict-origin-when-cross-origin';
          image.addEventListener('load', () => { loaded += 1; });
          image.addEventListener('error', () => {
            image.remove();
            failed += 1;
            if (loaded === 0 && failed === 3) onUnavailable();
          });
          image.src = `https://tile.openstreetmap.org/${key}.png`;
          tiles.set(key, image);
          tileLayer.append(image);
        }
        image.style.transform = `translate(${tile.left}px, ${tile.top}px)`;
      });
    }

    function draw() {
      const { clientWidth: width, clientHeight: height } = box;
      if (!view || !width || !height) return;
      drawTiles(width, height);
      const middle = project(view.center, view.zoom);
      markerLayer.replaceChildren(...markers.map((marker) => {
        const at = project(marker, view.zoom);
        const pin = document.createElement('span');
        pin.className = `order-map-pin ${marker.kind}`;
        pin.title = marker.label;
        pin.innerHTML = `<i class="fas fa-${marker.icon}" aria-hidden="true"></i>`;
        pin.style.transform = `translate(${Math.round(at.x - middle.x + width / 2)}px, ${Math.round(at.y - middle.y + height / 2)}px) translate(-50%, -50%)`;
        return pin;
      }));
    }

    function zoomBy(step) {
      if (!view) return;
      view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom + step));
      draw();
    }

    [['plus', 'تقريب', 1], ['minus', 'تبعيد', -1]].forEach(([icon, label, step]) => {
      const button = element('button', 'order-map-button', controls);
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML = `<i class="fas fa-${icon}" aria-hidden="true"></i>`;
      button.addEventListener('click', () => zoomBy(step));
    });

    // Dragging moves the map, by mouse or finger.
    let from = null;
    box.addEventListener('pointerdown', (event) => {
      if (!view || event.target.closest('button, a')) return;
      from = { x: event.clientX, y: event.clientY, center: project(view.center, view.zoom) };
      box.setPointerCapture(event.pointerId);
    });
    box.addEventListener('pointermove', (event) => {
      if (!from) return;
      view.center = unproject({
        x: from.center.x - (event.clientX - from.x),
        y: from.center.y - (event.clientY - from.y),
      }, view.zoom);
      draw();
    });
    ['pointerup', 'pointercancel'].forEach((name) => box.addEventListener(name, () => { from = null; }));
    if (typeof ResizeObserver === 'function') new ResizeObserver(draw).observe(box);

    return {
      show(next) {
        markers = next;
        if (!view && markers.length > 0) view = fitView(markers, box.clientWidth, box.clientHeight);
        draw();
      },
    };
  }

  window.createOrderMap = createOrderMap;
  window.orderMapMath = { project, unproject, fitView, visibleTiles };
}());
