// On phones every list is cards, not a table wider than the screen (the
// owner, 2026-12-23): each cell carries its column's name (data-label), and
// style.css shows the row as a card with the name beside the value. A
// computer keeps the table.
(function tableCards() {
  /** The name of each column, one per cell place (a heading may span two). */
  function columnNames(table) {
    const names = [];
    const row = table.tHead?.rows[table.tHead.rows.length - 1];
    [...(row?.cells || [])].forEach((cell) => {
      for (let i = 0; i < (cell.colSpan || 1); i += 1) names.push(cell.textContent.trim());
    });
    return names;
  }

  function label(table) {
    const names = columnNames(table);
    if (names.length < 3) return;
    table.classList.add('card-table');
    [...table.rows].forEach((row) => {
      if (row.parentElement === table.tHead) return;
      let place = 0;
      [...row.cells].forEach((cell) => {
        const span = cell.colSpan || 1;
        const name = span > 1 ? '' : (names[place] || '');
        place += span;
        // The buttons of a row take its whole width, with no name.
        const buttons = /^(ال)?إجراء(ات)?$/.test(name) || name === '';
        if (cell.dataset.label !== name) cell.dataset.label = name;
        cell.classList.toggle('card-wide', buttons);
      });
    });
  }

  let waiting = false;
  function labelAll() {
    waiting = false;
    // .ma-table and .reps-table fold in their own way (css/money-account.css, css/reps.css).
    document.querySelectorAll('.main-content table:not(.ma-table, .reps-table), .modal-box table:not(.ma-table, .reps-table)').forEach(label);
  }
  new MutationObserver((changes) => {
    if (waiting || !changes.some((change) => change.addedNodes.length > 0)) return;
    waiting = true;
    queueMicrotask(labelAll);
  }).observe(document.body, { childList: true, subtree: true });
  labelAll();
}());
