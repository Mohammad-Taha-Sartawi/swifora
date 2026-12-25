const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const fsPromises = fs.promises;

const MAX_PROVIDER_DOCUMENT_SIZE =
  5 * 1024 * 1024;

const PROVIDER_DOCUMENT_KINDS =
  Object.freeze([
    'identity_document',
    'driver_license',
    'vehicle_license',
    'personal_photo',
    'other',
  ]);

// What the dashboard calls each kind (staff choose one when uploading).
const PROVIDER_DOCUMENT_LABELS =
  Object.freeze({
    driver_license: 'رخصة القيادة',
    identity_document: 'الهوية الشخصية',
    vehicle_license: 'رخصة المركبة',
    personal_photo: 'صورة شخصية',
    other: 'أخرى',
  });

// Staff uploads from the dashboard: pictures or PDF, a short description,
// and at most this many documents per driver.
const MAX_PROVIDER_DOCUMENTS = 30;
const MAX_PROVIDER_DOCUMENT_DESCRIPTION = 100;

const REQUIRED_PROVIDER_DOCUMENT_FIELDS =
  Object.freeze([
    {
      fieldName: 'driverLicenseDocument',
      kind: 'driver_license',
    },
  ]);

const REQUIRED_PROVIDER_DOCUMENT_KINDS =
  Object.freeze(
    REQUIRED_PROVIDER_DOCUMENT_FIELDS
      .map((entry) => entry.kind),
  );

const ALLOWED_CONTENT_TYPES =
  Object.freeze([
    'image/jpeg',
    'image/png',
  ]);

function providerDocumentError(
  message,
  code = 'INVALID_PROVIDER_DOCUMENT',
) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function storageUnavailable(message) {
  return providerDocumentError(
    message,
    'PROVIDER_DOCUMENT_STORAGE_UNAVAILABLE',
  );
}

function isWithin(parent, candidate) {
  const relative =
    path.relative(parent, candidate);

  return (
    relative === ''
    || (
      !relative.startsWith(`..${path.sep}`)
      && relative !== '..'
      && !path.isAbsolute(relative)
    )
  );
}

function validateProviderDocumentsRoot(
  candidate,
) {
  const backendRoot =
    path.resolve(__dirname, '../..');

  const resolved =
    path.resolve(candidate);

  const blockedRoots = [
    path.join(backendRoot, 'uploads'),
    path.join(
      backendRoot,
      'src',
      'public',
    ),
  ];

  for (const blocked of blockedRoots) {
    if (isWithin(blocked, resolved)) {
      throw storageUnavailable(
        'Provider document storage cannot use a public upload directory.',
      );
    }
  }

  return resolved;
}

function providerDocumentsRoot(
  env = process.env,
) {
  const configured =
    typeof env.PROVIDER_DOCUMENTS_DIR
      === 'string'
      ? env.PROVIDER_DOCUMENTS_DIR.trim()
      : '';

  if (configured) {
    if (!path.isAbsolute(configured)) {
      throw storageUnavailable(
        'PROVIDER_DOCUMENTS_DIR must be an absolute path.',
      );
    }

    return validateProviderDocumentsRoot(
      configured,
    );
  }

  if (env.NODE_ENV === 'production') {
    throw storageUnavailable(
      'PROVIDER_DOCUMENTS_DIR is required in production.',
    );
  }

  return validateProviderDocumentsRoot(
    path.resolve(
      __dirname,
      '../../private/provider-documents',
    ),
  );
}

function detectDocumentType(file) {
  if (
    !file
    || !Buffer.isBuffer(file.buffer)
    || file.buffer.length === 0
  ) {
    throw providerDocumentError(
      'Provider document is empty.',
    );
  }

  if (
    file.buffer.length
    > MAX_PROVIDER_DOCUMENT_SIZE
  ) {
    throw providerDocumentError(
      'Provider document exceeds the size limit.',
    );
  }

  const buffer = file.buffer;

  const jpeg =
    buffer.length >= 3
    && buffer[0] === 0xff
    && buffer[1] === 0xd8
    && buffer[2] === 0xff;

  const pngSignature = [
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
  ];

  const png =
    buffer.length >= pngSignature.length
    && pngSignature.every(
      (value, index) =>
        buffer[index] === value,
    );

  let contentType;
  let extension;

  if (jpeg) {
    contentType = 'image/jpeg';
    extension = '.jpg';
  } else if (png) {
    contentType = 'image/png';
    extension = '.png';
  } else {
    throw providerDocumentError(
      'Provider document content is not an allowed image.',
    );
  }

  if (
    !ALLOWED_CONTENT_TYPES.includes(
      file.mimetype,
    )
    || file.mimetype !== contentType
  ) {
    throw providerDocumentError(
      'Provider document MIME type does not match its content.',
    );
  }

  return {
    contentType,
    extension,
    size: buffer.length,
  };
}

function inspectProviderDocumentFiles(files) {
  const source =
    files && typeof files === 'object'
      ? files
      : {};

  const allowed =
    new Set(
      REQUIRED_PROVIDER_DOCUMENT_FIELDS
        .map((entry) => entry.fieldName),
    );

  for (const fieldName of Object.keys(source)) {
    const entries = source[fieldName];

    if (
      Array.isArray(entries)
      && entries.length === 0
    ) {
      continue;
    }

    if (!allowed.has(fieldName)) {
      throw providerDocumentError(
        'Unexpected provider document field.',
      );
    }
  }

  return REQUIRED_PROVIDER_DOCUMENT_FIELDS
    .map(({ fieldName, kind }) => {
      const entries = source[fieldName];

      if (
        !Array.isArray(entries)
        || entries.length !== 1
      ) {
        throw providerDocumentError(
          'The driver-license document is required.',
          'PROVIDER_DOCUMENTS_REQUIRED',
        );
      }

      const file = entries[0];
      const detected =
        detectDocumentType(file);

      return {
        fieldName,
        kind,
        buffer: file.buffer,
        contentType:
          detected.contentType,
        extension:
          detected.extension,
        size:
          detected.size,
      };
    });
}

async function persistProviderDocumentFiles(
  inspectedFiles,
  options = {},
) {
  const root =
    options.root
      ? validateProviderDocumentsRoot(
          path.resolve(options.root),
        )
      : providerDocumentsRoot(
          options.env || process.env,
        );

  await fsPromises.mkdir(
    root,
    {
      recursive: true,
      mode: 0o700,
    },
  );

  const persisted = [];
  const storageKeys = inspectedFiles.map(
    (file) => `${crypto.randomUUID()}${file.extension}`,
  );

  // Told of the names before any file is there (services/looseFiles.js).
  if (options.beforeWrite) {
    await options.beforeWrite(
      storageKeys.map((storageKey) => ({ storageKey })),
    );
  }

  try {
    for (const [index, file] of inspectedFiles.entries()) {
      const storageKey = storageKeys[index];

      const fullPath =
        path.join(root, storageKey);

      await fsPromises.writeFile(
        fullPath,
        file.buffer,
        {
          flag: 'wx',
          mode: 0o600,
        },
      );

      persisted.push({
        kind: file.kind,
        ...(file.side ? { side: file.side } : {}),
        storageKey,
        contentType:
          file.contentType,
        size: file.size,
        sha256:
          crypto
            .createHash('sha256')
            .update(file.buffer)
            .digest('hex'),
        uploadedAt:
          new Date(),
      });
    }

    return persisted;
  } catch (error) {
    await deleteProviderDocuments(
      persisted,
      { root },
    ).catch(() => {});

    throw error;
  }
}

function providerDocumentPath(
  storageKey,
  options = {},
) {
  if (
    typeof storageKey !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|pdf)$/i
      .test(storageKey)
  ) {
    throw providerDocumentError(
      'Invalid provider document storage key.',
    );
  }

  const root =
    options.root
      ? validateProviderDocumentsRoot(
          path.resolve(options.root),
        )
      : providerDocumentsRoot(
          options.env || process.env,
        );

  const fullPath =
    path.resolve(root, storageKey);

  if (!isWithin(root, fullPath)) {
    throw providerDocumentError(
      'Invalid provider document path.',
    );
  }

  return fullPath;
}

async function deleteProviderDocuments(
  documents,
  options = {},
) {
  if (!Array.isArray(documents)) {
    return;
  }

  for (const document of documents) {
    if (
      !document
      || typeof document.storageKey
        !== 'string'
    ) {
      continue;
    }

    const fullPath =
      providerDocumentPath(
        document.storageKey,
        options,
      );

    try {
      await fsPromises.unlink(fullPath);
    } catch (error) {
      if (
        error
        && error.code === 'ENOENT'
      ) {
        continue;
      }

      throw error;
    }
  }
}

function requiredProviderDocumentsPresent(
  documents,
) {
  if (!Array.isArray(documents)) {
    return false;
  }

  const kinds =
    new Set(
      documents.map(
        (document) => document?.kind,
      ),
    );

  return REQUIRED_PROVIDER_DOCUMENT_KINDS
    .every(
      (kind) => kinds.has(kind),
    );
}

function findProviderDocument(
  documents,
  kind,
) {
  if (
    !PROVIDER_DOCUMENT_KINDS
      .includes(kind)
    || !Array.isArray(documents)
  ) {
    return null;
  }

  return (
    documents.find(
      (document) =>
        document?.kind === kind,
    )
    || null
  );
}

const DOCUMENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A document's id in URLs: its random file name without the extension. */
function providerDocumentId(document) {
  const key =
    typeof document?.storageKey === 'string'
      ? document.storageKey
      : '';

  const id = key.replace(/\.[a-z]+$/i, '');

  return DOCUMENT_ID_PATTERN.test(id)
    ? id.toLowerCase()
    : '';
}

function isProviderDocumentId(value) {
  return typeof value === 'string'
    && DOCUMENT_ID_PATTERN.test(value);
}

function findProviderDocumentById(
  documents,
  id,
) {
  if (
    !isProviderDocumentId(id)
    || !Array.isArray(documents)
  ) {
    return null;
  }

  const wanted = id.toLowerCase();

  return (
    documents.find(
      (document) =>
        providerDocumentId(document) === wanted,
    )
    || null
  );
}

function providerDocumentLabel(document) {
  const kind =
    PROVIDER_DOCUMENT_LABELS[document?.kind]
    || PROVIDER_DOCUMENT_LABELS.other;

  const description =
    typeof document?.description === 'string'
      ? document.description.trim()
      : '';

  return description
    ? `${kind} — ${description}`
    : kind;
}

function providerDocumentMetadata(document) {
  return {
    id: providerDocumentId(document),
    kind: document.kind,
    description:
      typeof document.description === 'string'
        ? document.description
        : '',
    contentType:
      document.contentType,
    size: document.size,
    uploadedAt:
      document.uploadedAt,
    uploadedByName:
      typeof document.uploadedBy?.name === 'string'
        ? document.uploadedBy.name
        : '',
    // 'front' or 'back' of a card the driver sent (services/vehiclePapers.js).
    ...(document.side ? { side: document.side } : {}),
    // Sent by the driver from his app; [shown]: a photo of his the team lets
    // customers see (services/driverIdentity.js).
    ...(document.byDriver === true ? { byDriver: true, shown: document.shown === true } : {}),
  };
}

function providerDocumentDownloadName(
  kind,
  contentType,
) {
  const extension =
    contentType === 'application/pdf'
      ? 'pdf'
      : (
          contentType === 'image/png'
            ? 'png'
            : 'jpg'
        );

  const prefix =
    {
      driver_license: 'driver-license',
      identity_document: 'identity-document',
      vehicle_license: 'vehicle-license',
      personal_photo: 'personal-photo',
    }[kind]
    || 'document';

  return `${prefix}.${extension}`;
}

function staffDocumentError(
  status,
  code,
  message,
) {
  const error = providerDocumentError(message, code);
  error.status = status;
  return error;
}

const DECLARED_TYPE_ALIASES =
  Object.freeze({
    'image/jpg': 'image/jpeg',
    'image/pjpeg': 'image/jpeg',
    'application/x-pdf': 'application/pdf',
  });

/** The file type from its first bytes: JPEG, PNG or PDF, else null. */
function detectStaffDocumentType(buffer) {
  if (
    buffer.length >= 3
    && buffer[0] === 0xff
    && buffer[1] === 0xd8
    && buffer[2] === 0xff
  ) {
    return { contentType: 'image/jpeg', extension: '.jpg' };
  }

  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  if (
    buffer.length >= png.length
    && png.every((value, index) => buffer[index] === value)
  ) {
    return { contentType: 'image/png', extension: '.png' };
  }

  if (
    buffer.length >= 5
    && buffer.subarray(0, 5).toString('latin1') === '%PDF-'
  ) {
    return { contentType: 'application/pdf', extension: '.pdf' };
  }

  return null;
}

/**
 * Checks a document a staff member uploads from the dashboard: [file] from
 * multer (memory), [fields] the form's kind and description. Throws an
 * error with .status, .code and an Arabic .message for the dashboard.
 */
function inspectStaffProviderDocument(
  file,
  fields = {},
) {
  const kind =
    typeof fields?.kind === 'string'
      ? fields.kind.trim()
      : '';

  if (!PROVIDER_DOCUMENT_KINDS.includes(kind)) {
    throw staffDocumentError(
      400,
      'DOCUMENT_KIND_INVALID',
      'اختر نوع الوثيقة.',
    );
  }

  const description =
    typeof fields?.description === 'string'
      ? fields.description
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      : '';

  if (
    description.length
    > MAX_PROVIDER_DOCUMENT_DESCRIPTION
  ) {
    throw staffDocumentError(
      400,
      'DOCUMENT_DESCRIPTION_TOO_LONG',
      `الوصف طويل: الحد ${MAX_PROVIDER_DOCUMENT_DESCRIPTION} حرف.`,
    );
  }

  if (
    !file
    || !Buffer.isBuffer(file.buffer)
    || file.buffer.length === 0
  ) {
    throw staffDocumentError(
      400,
      'DOCUMENT_FILE_REQUIRED',
      'اختر ملفاً لرفعه.',
    );
  }

  if (file.buffer.length > MAX_PROVIDER_DOCUMENT_SIZE) {
    throw staffDocumentError(
      413,
      'DOCUMENT_TOO_LARGE',
      'الملف كبير: الحد 5 ميغابايت.',
    );
  }

  const detected =
    detectStaffDocumentType(file.buffer);

  if (!detected) {
    throw staffDocumentError(
      415,
      'DOCUMENT_TYPE_NOT_ALLOWED',
      'نوع الملف غير مسموح. المسموح: صورة JPG أو PNG أو ملف PDF.',
    );
  }

  // The type the browser declared must agree with the content (a renamed
  // file is refused); a browser that declares nothing is judged by content.
  const declaredRaw =
    String(file.mimetype || '')
      .toLowerCase()
      .split(';')[0]
      .trim();

  const declared =
    DECLARED_TYPE_ALIASES[declaredRaw]
    || declaredRaw;

  if (
    declared
    && declared !== 'application/octet-stream'
    && declared !== detected.contentType
  ) {
    throw staffDocumentError(
      415,
      'DOCUMENT_TYPE_MISMATCH',
      'نوع الملف لا يطابق محتواه. المسموح: صورة JPG أو PNG أو ملف PDF.',
    );
  }

  return {
    kind,
    description,
    buffer: file.buffer,
    contentType: detected.contentType,
    extension: detected.extension,
    size: file.buffer.length,
  };
}

module.exports = {
  MAX_PROVIDER_DOCUMENT_SIZE,
  MAX_PROVIDER_DOCUMENTS,
  MAX_PROVIDER_DOCUMENT_DESCRIPTION,
  PROVIDER_DOCUMENT_KINDS,
  PROVIDER_DOCUMENT_LABELS,
  inspectStaffProviderDocument,
  providerDocumentId,
  isProviderDocumentId,
  findProviderDocumentById,
  providerDocumentLabel,
  REQUIRED_PROVIDER_DOCUMENT_FIELDS,
  REQUIRED_PROVIDER_DOCUMENT_KINDS,
  ALLOWED_CONTENT_TYPES,
  providerDocumentsRoot,
  validateProviderDocumentsRoot,
  inspectProviderDocumentFiles,
  persistProviderDocumentFiles,
  providerDocumentPath,
  deleteProviderDocuments,
  requiredProviderDocumentsPresent,
  findProviderDocument,
  providerDocumentMetadata,
  providerDocumentDownloadName,
};
