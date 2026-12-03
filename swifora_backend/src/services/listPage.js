// Pages of the dashboard lists (orders, drivers, customers, invoices...).
//
// A list request may carry ?page= (1 = the first page, in the list's usual
// order) and ?pageSize=; both are clamped, so a crafted value can neither
// ask the database for everything at once nor skip millions of rows.
// The answer carries the rows of that page with { total, page, pages,
// pageSize } so the dashboard can show "صفحة X من Y" and the total count.

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE = 10000;

/** The first value of a query parameter (a repeated key arrives as an array). */
function firstValue(value) {
  return Array.isArray(value) ? value[0] : value;
}

function clampInteger(value, min, max, fallback) {
  const number = Number.parseInt(String(firstValue(value) ?? ''), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/**
 * { page, pageSize, skip } from a request's query.
 * [defaultSize] is the page size when the request does not name one.
 */
function pageRequest(query = {}, { defaultSize = DEFAULT_PAGE_SIZE } = {}) {
  const pageSize = clampInteger(query.pageSize, 1, MAX_PAGE_SIZE, defaultSize);
  const page = clampInteger(query.page, 1, MAX_PAGE, 1);
  return { page, pageSize, skip: (page - 1) * pageSize };
}

/** { total, page, pages, pageSize } for the answer. */
function pageInfo(total, { page, pageSize }) {
  const count = Math.max(0, Number(total) || 0);
  return {
    total: count,
    page,
    pages: Math.max(1, Math.ceil(count / pageSize)),
    pageSize,
  };
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_PAGE,
  pageRequest,
  pageInfo,
};
