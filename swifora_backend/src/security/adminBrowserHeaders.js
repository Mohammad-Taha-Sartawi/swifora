const helmet = require('helmet');

const INVALID_CSP_HOST =
  'invalid.invalid';

function getCspRequestHost(req) {
  const rawHost =
    req.get('host');

  if (typeof rawHost !== 'string') {
    return null;
  }

  const host =
    rawHost.trim();

  const match = host.match(
    /^(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/,
  );

  if (!match) {
    return null;
  }

  if (
    match[1]
    && Number(match[1]) > 65535
  ) {
    return null;
  }

  return host;
}

function sameHostSocketSource(scheme) {
  return (req) => {
    const host =
      getCspRequestHost(req)
      || INVALID_CSP_HOST;

    return `${scheme}://${host}`;
  };
}

// Browser features the dashboard never uses are switched off.
const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'hid=()',
  'midi=()',
  'display-capture=()',
  'interest-cohort=()',
].join(', ');

function createAdminBrowserHeaders() {
  const helmetHeaders = createHelmetHeaders();
  return function adminBrowserHeaders(req, res, next) {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    // The dashboard is never listed by search engines.
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return helmetHeaders(req, res, next);
  };
}

function createHelmetHeaders() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: [
          "'self'",
        ],
        baseUri: [
          "'none'",
        ],
        connectSrc: [
          "'self'",
          sameHostSocketSource('ws'),
          sameHostSocketSource('wss'),
        ],
        fontSrc: [
          "'self'",
          'https://fonts.gstatic.com',
          'https://cdnjs.cloudflare.com',
        ],
        formAction: [
          "'self'",
        ],
        frameAncestors: [
          "'none'",
        ],
        frameSrc: [
          "'none'",
        ],
        imgSrc: [
          "'self'",
          'data:',
          // Street tiles of the order window's map (public/js/order-map.js).
          'https://tile.openstreetmap.org',
        ],
        objectSrc: [
          "'none'",
        ],
        scriptSrc: [
          "'self'",
        ],
        scriptSrcAttr: [
          "'none'",
        ],
        styleSrc: [
          "'self'",
          'https://fonts.googleapis.com',
          'https://cdnjs.cloudflare.com',
        ],
        styleSrcAttr: [
          "'none'",
        ],
        workerSrc: [
          "'self'",
        ],
      },
    },
    crossOriginEmbedderPolicy: false,
    frameguard: {
      action: 'deny',
    },
    referrerPolicy: {
      policy: 'same-origin',
    },
  });
}

module.exports = {
  PERMISSIONS_POLICY,
  createAdminBrowserHeaders,
};
