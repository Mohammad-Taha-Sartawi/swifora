// Ready lists of permissions for a staff account (the owner, 2026-12-24):
// a few that come with the dashboard, and the owner's own. Choosing one only
// fills the ticks of the form. Nothing links an account to the template it
// started from, so changing a template changes no account.
const crypto = require('node:crypto');
const { readFresh, saveOwnerValue } = require('./ownerSettings');
const { PERMISSIONS_VERSION, expandPermissions } = require('./permissionVersions');
const { cleanGovernorates, placesText } = require('./staffPlaces');

const KEY = 'staff.permissionTemplates';
const TEMPLATES_MAX = 30;
const NAME_MAX = 40;

const READY = Object.freeze([
  {
    id: 'support',
    name: 'دعم',
    permissions: ['dashboard.view', 'orders.view', 'orders.chat', 'drivers.view', 'users.view', 'users.add', 'stores.view', 'stores.chat',
      'reports.view', 'reports.reply', 'reports.status', 'reports.open', 'reports.assign', 'chat.view', 'chat.send', 'chat.resolve',
      'broadcast.view', 'broadcast.oneDriver', 'broadcast.oneUser', 'broadcast.oneStore', 'feedback.view', 'feedback.reply'],
  },
  {
    id: 'accountant',
    name: 'محاسب',
    permissions: ['dashboard.view', 'dashboard.money', 'orders.view', 'drivers.view', 'stores.view', 'commissions.view', 'paymentCodes.generate',
      'customerRefunds.view', 'statements.view', 'statements.export', 'invoices.view', 'storeBilling.view', 'storeBilling.pay', 'storeBilling.code'],
  },
  {
    id: 'orders',
    name: 'متابعة طلبات',
    permissions: ['dashboard.view', 'orders.view', 'orders.chat', 'orders.cancel', 'orders.resend', 'orders.complete', 'orders.endSuspension',
      'orders.rejectOffer', 'orders.driver', 'orders.edit', 'orders.widen', 'orders.store_act', 'orders.codes', 'drivers.view', 'users.view',
      'stores.view', 'stores.chat', 'stores.cancelOrder', 'chat.view', 'chat.send'],
  },
  {
    id: 'registrations',
    name: 'مراجعة تسجيلات',
    permissions: ['drivers.view', 'drivers.documents', 'registrations.view', 'registrations.approve', 'registrations.reject',
      'stores.view', 'stores.approve', 'stores.reject'],
  },
]);

class TemplateError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const shown = (template, ready) => ({
  id: template.id, name: template.name, permissions: expandPermissions(template.permissions, template.permissionsVersion || PERMISSIONS_VERSION), ready,
  // Without them it says nothing of the governorates, and the form keeps its own.
  ...(template.governorates ? { governorates: template.governorates } : {}),
});

/** Every template, the ready ones first. */
async function listTemplates() {
  const own = (await readFresh(KEY))?.value || [];
  return [...READY.map((template) => shown(template, true)), ...own.map((template) => shown(template, false))];
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (name.length < 2 || name.length > NAME_MAX) throw new TemplateError(400, `اسم القالب من حرفين لـ${NAME_MAX} حرف.`);
  return name;
}

/** The ticks as they are kept: only what an account may be given, never what is the owner's alone. */
function cleanPermissions(body) {
  const sent = Array.isArray(body?.permissions) ? [...new Set(body.permissions.map(String))] : [];
  if (!sent.length) throw new TemplateError(400, 'علّم صلاحية وحدة على الأقل.');
  if (sent.some((key) => !expandPermissions([key], body.permissionsVersion).length)) {
    throw new TemplateError(400, 'القالب فيه إشي للمدير بس أو مش معروف. حدّث الصفحة وجرّب.');
  }
  return { permissions: expandPermissions(sent, body.permissionsVersion), permissionsVersion: PERMISSIONS_VERSION };
}

/** The governorates it carries ([] is all of them), or null for none said. */
function cleanPlaces(body) {
  if (body?.governorates === undefined || body.governorates === null) return null;
  const { governorates, error } = cleanGovernorates(body.governorates);
  if (error) throw new TemplateError(400, error);
  return governorates;
}

const placesSaid = (places) => (places ? `، لـ${placesText(places)}` : '');

function refuseTakenName(own, name, id = '') {
  if ([...READY, ...own].some((template) => template.id !== id && template.name === name)) {
    throw new TemplateError(409, `في قالب اسمه «${name}». اختار اسم ثاني.`);
  }
}

/** Changes the owner's templates with [change] (of the list as it is now), again when another screen saved first. */
async function changeOwn(adminId, change) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const doc = await readFresh(KEY);
    const { own, done } = change([...(doc?.value || [])]);
    // eslint-disable-next-line no-await-in-loop
    if (await saveOwnerValue(KEY, own, { version: doc?.version || 0, adminId })) return done;
  }
  throw new TemplateError(409, 'القوالب عم تتغيّر من شاشة ثانية. جرّب كمان مرة.');
}

function addTemplate(adminId, body) {
  const name = cleanName(body?.name);
  const ticks = cleanPermissions(body);
  const places = cleanPlaces(body);
  return changeOwn(adminId, (own) => {
    if (own.length >= TEMPLATES_MAX) throw new TemplateError(400, `أكثر إشي ${TEMPLATES_MAX} قالب. احذف واحد أول.`);
    refuseTakenName(own, name);
    const template = { id: crypto.randomUUID(), name, ...ticks, ...(places ? { governorates: places } : {}) };
    return { own: [...own, template], done: { id: template.id, message: `حفظت قالب صلاحيات «${name}» (${ticks.permissions.length} صلاحية${placesSaid(places)})` } };
  });
}

function templateIn(own, id) {
  const template = own.find((one) => one.id === id);
  if (!template) throw new TemplateError(404, 'القالب مش موجود. يمكن انحذف.');
  return template;
}

/** A new name, new ticks (with the governorates said with them, or none), or both. */
function changeTemplate(adminId, id, body) {
  const name = body?.name === undefined ? null : cleanName(body.name);
  const ticks = body?.permissions === undefined ? null : { ...cleanPermissions(body), governorates: cleanPlaces(body) };
  return changeOwn(adminId, (own) => {
    const before = templateIn(own, id);
    if (name) refuseTakenName(own, name, id);
    const next = { ...before, ...(name ? { name } : {}), ...(ticks || {}) };
    const said = [
      next.name !== before.name && `اسمه كان «${before.name}»`,
      ticks && `فيه ${ticks.permissions.length} صلاحية (كان ${before.permissions.length})${placesSaid(ticks.governorates)}`,
    ].filter(Boolean).join('، ');
    return { own: own.map((template) => (template === before ? next : template)), done: { id, message: `غيّرت قالب صلاحيات «${next.name}»${said ? `: ${said}` : ''}` } };
  });
}

function removeTemplate(adminId, id) {
  return changeOwn(adminId, (own) => {
    const gone = templateIn(own, id);
    return { own: own.filter((template) => template !== gone), done: { id, message: `حذفت قالب صلاحيات «${gone.name}»` } };
  });
}

module.exports = {
  TemplateError, addTemplate, changeTemplate, listTemplates, removeTemplate,
};
