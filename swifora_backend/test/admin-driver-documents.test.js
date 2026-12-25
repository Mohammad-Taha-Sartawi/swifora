// A driver's documents in the dashboard: staff with drivers.documentsManage
// add pictures (JPG, PNG) or PDF files up to 5 MB, with a kind and a short
// description, and delete them after a confirmation. Opening, adding and
// deleting are written to the staff activity log.
// integration/driver-documents.integration.js runs the real routes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const storage = require('../src/services/providerDocumentStorage');
const {
  PERMISSION_LABELS,
  ROUTE_RULES,
  ruleFor,
  requiredPermission,
} = require('../src/services/adminPermissions');
const { ACTIONS } = require('../src/services/adminUiLabels');
const User = require('../src/models/User');

const root = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const DRIVER = '64b7f0c2a1b2c3d4e5f60718';
const DOC = '3f2a9c1e-4b5d-4e6f-8a7b-1c2d3e4f5a6b';

const jpeg = () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const png = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const pdf = () => Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n', 'latin1');

function inspectError(file, fields) {
  try {
    storage.inspectStaffProviderDocument(file, fields);
  } catch (error) {
    return error;
  }
  assert.fail('the document was accepted');
  return null;
}

test('a staff upload accepts JPG, PNG and PDF and judges the type by content', () => {
  const cases = [
    [jpeg(), 'image/jpeg', 'image/jpeg', '.jpg'],
    [jpeg(), 'image/jpg', 'image/jpeg', '.jpg'],
    [png(), 'image/png', 'image/png', '.png'],
    [pdf(), 'application/pdf', 'application/pdf', '.pdf'],
    // A browser that does not say what the file is: the content decides.
    [pdf(), 'application/octet-stream', 'application/pdf', '.pdf'],
    [png(), '', 'image/png', '.png'],
  ];
  for (const [buffer, mimetype, contentType, extension] of cases) {
    const inspected = storage.inspectStaffProviderDocument(
      { buffer, mimetype },
      { kind: 'vehicle_license', description: '  تجديد   2027 ' },
    );
    assert.equal(inspected.contentType, contentType, mimetype);
    assert.equal(inspected.extension, extension);
    assert.equal(inspected.kind, 'vehicle_license');
    assert.equal(inspected.description, 'تجديد 2027');
    assert.equal(inspected.size, buffer.length);
  }
});

test('a staff upload refuses other files, renamed files, big files and bad fields', () => {
  const kind = { kind: 'driver_license' };

  // Not a picture or a PDF (GIF, HTML, SVG), whatever the browser says.
  for (const [buffer, mimetype] of [
    [Buffer.from('GIF89a\x01\x00', 'latin1'), 'image/gif'],
    [Buffer.from('<html><script>alert(1)</script></html>'), 'application/pdf'],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png'],
  ]) {
    const error = inspectError({ buffer, mimetype }, kind);
    assert.equal(error.status, 415);
    assert.equal(error.code, 'DOCUMENT_TYPE_NOT_ALLOWED');
    assert.match(error.message, /JPG أو PNG أو ملف PDF/);
  }

  // A picture sent as a PDF (or the other way round): refused.
  const mismatch = inspectError({ buffer: png(), mimetype: 'application/pdf' }, kind);
  assert.equal(mismatch.status, 415);
  assert.equal(mismatch.code, 'DOCUMENT_TYPE_MISMATCH');

  const big = Buffer.alloc(storage.MAX_PROVIDER_DOCUMENT_SIZE + 1);
  pdf().copy(big);
  const tooBig = inspectError({ buffer: big, mimetype: 'application/pdf' }, kind);
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.code, 'DOCUMENT_TOO_LARGE');
  assert.equal(storage.MAX_PROVIDER_DOCUMENT_SIZE, 5 * 1024 * 1024);

  assert.equal(inspectError(undefined, kind).code, 'DOCUMENT_FILE_REQUIRED');
  assert.equal(inspectError({ buffer: Buffer.alloc(0), mimetype: 'image/png' }, kind).code, 'DOCUMENT_FILE_REQUIRED');

  for (const bad of [{}, { kind: 'passport' }, { kind: '__proto__' }, { kind: ['driver_license'] }]) {
    const error = inspectError({ buffer: png(), mimetype: 'image/png' }, bad);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'DOCUMENT_KIND_INVALID');
  }

  const long = inspectError(
    { buffer: png(), mimetype: 'image/png' },
    { kind: 'other', description: 'ا'.repeat(storage.MAX_PROVIDER_DOCUMENT_DESCRIPTION + 1) },
  );
  assert.equal(long.code, 'DOCUMENT_DESCRIPTION_TOO_LONG');

  // Direction marks and control characters cannot reorder the log or the window.
  const cleaned = storage.inspectStaffProviderDocument(
    { buffer: png(), mimetype: 'image/png' },
    { kind: 'other', description: 'وجه‮خلفي\u0000\n' },
  );
  assert.equal(cleaned.description, 'وجه خلفي');
});

test('every document is addressed by its random id; PDF files are kept like pictures', () => {
  const documents = [
    { kind: 'driver_license', storageKey: `${DOC}.jpg` },
    { kind: 'other', storageKey: '5a0b6c7d-1e2f-4a3b-9c4d-5e6f7a8b9c0d.pdf' },
  ];
  assert.equal(storage.providerDocumentId(documents[0]), DOC);
  assert.equal(storage.findProviderDocumentById(documents, DOC.toUpperCase()), documents[0]);
  assert.equal(storage.findProviderDocumentById(documents, '5a0b6c7d-1e2f-4a3b-9c4d-5e6f7a8b9c0d'), documents[1]);
  assert.equal(storage.findProviderDocumentById(documents, '../../etc/passwd'), null);
  assert.equal(storage.isProviderDocumentId(`${DOC}.jpg`), false);

  const dir = path.join(require('os').tmpdir(), 'swifora-doc-path-test');
  assert.match(storage.providerDocumentPath(`${DOC}.pdf`, { root: dir }), /\.pdf$/);
  assert.throws(() => storage.providerDocumentPath(`${DOC}.html`, { root: dir }));

  assert.equal(storage.providerDocumentDownloadName('vehicle_license', 'application/pdf'), 'vehicle-license.pdf');
  assert.equal(storage.providerDocumentDownloadName('other', 'image/png'), 'document.png');
  assert.equal(
    storage.providerDocumentLabel({ kind: 'vehicle_license', description: 'تجديد 2027' }),
    'رخصة المركبة — تجديد 2027',
  );
  assert.equal(storage.providerDocumentLabel({ kind: 'personal_photo' }), 'صورة شخصية');
});

test('the driver record keeps PDF documents, the new kinds, a description and who added it', () => {
  const user = new User({
    fullName: 'سائق',
    email: 'driver@example.test',
    password: 'x',
    role: 'provider',
    providerDocuments: [{
      kind: 'vehicle_license',
      storageKey: `${DOC}.pdf`,
      contentType: 'application/pdf',
      size: 100,
      sha256: 'a'.repeat(64),
      description: 'تجديد 2027',
      uploadedBy: { id: DRIVER, name: 'موظف' },
    }],
  });
  assert.equal(user.validateSync(), undefined);
  for (const kind of ['personal_photo', 'other', 'driver_license', 'identity_document']) {
    user.providerDocuments[0].kind = kind;
    assert.equal(user.validateSync(), undefined, kind);
  }
  user.providerDocuments[0].contentType = 'text/html';
  assert.ok(user.validateSync()?.errors);
});

test('adding and deleting need their own permission and are logged; opening a file is logged', () => {
  assert.match(PERMISSION_LABELS.get('drivers.documentsManage'), /إضافة وحذف وثائق السائقين/);

  const upload = ruleFor('POST', `/admin/drivers/documents/${DRIVER}`);
  assert.equal(requiredPermission(upload), 'drivers.documentsManage');
  assert.deepEqual(upload.rule.target, ['driver', 'id']);
  assert.equal(upload.rule.quiet, undefined);

  const remove = ruleFor('DELETE', `/admin/drivers/documents/${DRIVER}/files/${DOC}`);
  assert.equal(requiredPermission(remove), 'drivers.documentsManage');
  assert.deepEqual(remove.rule.target, ['driver', 'id']);
  assert.equal(remove.params.documentId, DOC);

  const open = ruleFor('GET', `/admin/drivers/documents/${DRIVER}/files/${DOC}`);
  assert.equal(requiredPermission(open), 'drivers.documents');
  assert.equal(open.rule.log, true);

  // The small pictures in the window: allowed with the list, not logged.
  const preview = ruleFor('GET', `/admin/drivers/documents/${DRIVER}/files/${DOC}/preview`);
  assert.equal(requiredPermission(preview), 'drivers.documents');
  assert.notEqual(preview.rule.log, true);

  // Viewing alone never lets an account change the documents.
  assert.equal(
    ROUTE_RULES.filter((rule) => rule.method !== 'GET' && /\/admin\/drivers\/documents\//.test(rule.path))
      .every((rule) => rule.permission === 'drivers.documentsManage'),
    true,
  );

  assert.deepEqual(ACTIONS.uploadDriverDocument, ['رفع وثيقة لسائق', 'drivers.documentsManage']);
  assert.deepEqual(ACTIONS.deleteDriverDocument, ['حذف وثيقة سائق', 'drivers.documentsManage']);
});

test('the documents window lists every file and offers upload, view, download and confirmed delete', () => {
  const main = read('src/public/js/main.js');
  const modals = read('src/views/admin/partials/modals.ejs');

  assert.match(main, /uploadDriverDocument: 'drivers\.documentsManage'/);
  assert.match(main, /deleteDriverDocument: 'drivers\.documentsManage'/);
  assert.match(main, /const adminActionHandlers = Object\.freeze\(\{[\s\S]*?uploadDriverDocument,[\s\S]*?deleteDriverDocument,/);

  // Deleting asks first, and says it cannot be undone.
  const deleteFn = main.match(/async function deleteDriverDocument\([\s\S]*?\n\}/)[0];
  assert.match(deleteFn, /await adminConfirm\(/);
  assert.match(deleteFn, /لا يمكن التراجع عن الحذف/);
  assert.match(deleteFn, /if \(!confirmed\) return;[\s\S]*method: 'DELETE'/);

  // Uploading sends the kind, the description and one file.
  const uploadFn = main.match(/async function uploadDriverDocument\([\s\S]*?\n\}/)[0];
  assert.match(uploadFn, /new FormData\(\)/);
  assert.match(uploadFn, /formData\.append\('file', file\)/);
  assert.match(uploadFn, /method: 'POST'/);
  assert.match(uploadFn, /DRIVER_DOCUMENT_MAX_BYTES/);

  // Each change of the papers reaches «وثائقه» in the open file too.
  const showFn = main.match(/async function showDriverPhoto\([\s\S]*?\n\}/)[0];
  for (const change of [uploadFn, deleteFn, showFn]) assert.match(change, /papersChanged\(providerId\);\s+await reloadDriverDocuments/);

  // Pictures show small, PDF files show an icon; everything opens in a new tab.
  const renderFn = main.match(/function renderDriverDocuments\([\s\S]*?\n\}/)[0];
  assert.match(renderFn, /'\/preview'/);
  assert.match(renderFn, /fa-file-pdf/);
  assert.match(renderFn, /target="_blank" rel="noopener noreferrer"/);
  assert.match(renderFn, /\?download=1/);
  assert.match(renderFn, /escapeHtml\(description\)/);
  assert.match(renderFn, /لا توجد وثائق لهذا السائق بعد/);

  // Applicants' documents stay view-only.
  assert.match(main, /if \(uploadForm\) uploadForm\.hidden = true;/);

  assert.match(modals, /<form id="driverDocumentUploadForm" class="ddoc-upload" hidden/);
  assert.match(modals, /accept="image\/jpeg,image\/png,application\/pdf,\.jpg,\.jpeg,\.png,\.pdf"/);
  assert.match(modals, /data-admin-action="uploadDriverDocument"/);
  for (const kind of storage.PROVIDER_DOCUMENT_KINDS) {
    assert.match(modals, new RegExp(`<option value="${kind}">${storage.PROVIDER_DOCUMENT_LABELS[kind]}</option>`));
  }
  // No inline style or handler (the dashboard CSP refuses them).
  const form = modals.match(/<form id="driverDocumentUploadForm"[\s\S]*?<\/form>/)[0];
  assert.doesNotMatch(form, /\sstyle=|\son[a-z]+=/i);
});
