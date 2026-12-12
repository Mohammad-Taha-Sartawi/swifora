// The company's tax details on every invoice (the owner, 2026-12-12): its
// name, its licensed dealer number (رقم المشتغل المرخص) and its address,
// written in the dashboard's settings and kept on the platform settings
// document (models/CommissionSetting.js, key 'platform').
//
// Frozen when issued: driver and store invoices are stored documents
// (models/DriverInvoice.js, models/StoreInvoice.js), so each one keeps the
// details as they were when it was issued; changing them later does not
// rewrite it. An invoice issued before this feature (or while the details
// were empty) has none of its own and shows the current ones. While all
// three are empty, invoices show nothing of them (no empty labels).
const CommissionSetting = require('../models/CommissionSetting');

const NAME_MAX_LENGTH = 120;
const ADDRESS_MAX_LENGTH = 200;
// Palestinian licensed dealer numbers are usually 9 digits; 6 to 12 digits
// are accepted to be safe (older or differently issued numbers).
const DEALER_NUMBER_PATTERN = /^\d{6,12}$/;

const EMPTY = Object.freeze({ name: '', dealerNumber: '', address: '' });

/** [value] as one trimmed line (newlines and repeated spaces folded). */
function oneLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Arabic-Indic and Persian digits as 0-9, spaces and dashes dropped. */
function plainDigits(value) {
  return oneLine(value)
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
    .replace(/[\s-]/g, '');
}

/** The details as stored (or frozen in an invoice), always three strings. */
function normalizeCompanyDetails(raw = {}) {
  return {
    name: oneLine(raw?.name).slice(0, NAME_MAX_LENGTH),
    dealerNumber: oneLine(raw?.dealerNumber),
    address: oneLine(raw?.address).slice(0, ADDRESS_MAX_LENGTH),
  };
}

function hasCompanyDetails(details) {
  return Boolean(details && (details.name || details.dealerNumber || details.address));
}

/** The details an invoice shows, or null when there are none. */
function companyView(raw) {
  const details = normalizeCompanyDetails(raw || {});
  return hasCompanyDetails(details) ? details : null;
}

/** Checks what the dashboard sent; every field may be left empty. */
function validateCompanyDetails(input = {}) {
  const name = oneLine(input?.companyName);
  const dealerNumber = plainDigits(input?.companyDealerNumber);
  const address = oneLine(input?.companyAddress);
  if (name.length > NAME_MAX_LENGTH) {
    return { ok: false, field: 'companyName', error: `اسم الشركة ${NAME_MAX_LENGTH} حرفاً على الأكثر.` };
  }
  if (dealerNumber && !DEALER_NUMBER_PATTERN.test(dealerNumber)) {
    return { ok: false, field: 'companyDealerNumber', error: 'رقم المشتغل المرخص أرقام فقط، من 6 إلى 12 رقماً.' };
  }
  if (address.length > ADDRESS_MAX_LENGTH) {
    return { ok: false, field: 'companyAddress', error: `العنوان ${ADDRESS_MAX_LENGTH} حرفاً على الأكثر.` };
  }
  return { ok: true, details: { name, dealerNumber, address } };
}

function fromSetting(setting) {
  return normalizeCompanyDetails({
    name: setting?.companyName,
    dealerNumber: setting?.companyDealerNumber,
    address: setting?.companyAddress,
  });
}

/** The current details (three empty strings when none are set). */
async function getCompanyDetails() {
  try {
    return fromSetting(await CommissionSetting.findOne({ key: 'platform' }).lean());
  } catch (_) {
    return { ...EMPTY };
  }
}

/** The dashboard saves the details: { ok, details } or { ok: false, error }. */
async function setCompanyDetails(input) {
  const checked = validateCompanyDetails(input);
  if (!checked.ok) return checked;
  const setting = await CommissionSetting.findOneAndUpdate(
    { key: 'platform' },
    {
      $set: {
        companyName: checked.details.name,
        companyDealerNumber: checked.details.dealerNumber,
        companyAddress: checked.details.address,
        updatedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
  return { ok: true, details: fromSetting(setting) };
}

/**
 * What [invoice] shows: the details frozen in it when issued, else the
 * current ones, else null. [current] may be passed to save a lookup.
 */
async function invoiceCompany(invoice, current = null) {
  const frozen = companyView(invoice?.company);
  if (frozen) return frozen;
  return companyView(current || await getCompanyDetails());
}

/** [invoice] with its company resolved (see invoiceCompany). */
async function withInvoiceCompany(invoice) {
  if (!invoice) return invoice;
  return { ...invoice, company: await invoiceCompany(invoice) };
}

module.exports = {
  NAME_MAX_LENGTH,
  ADDRESS_MAX_LENGTH,
  DEALER_NUMBER_PATTERN,
  normalizeCompanyDetails,
  hasCompanyDetails,
  companyView,
  validateCompanyDetails,
  getCompanyDetails,
  setCompanyDetails,
  invoiceCompany,
  withInvoiceCompany,
};
