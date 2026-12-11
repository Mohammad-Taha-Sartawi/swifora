const jwt = require('jsonwebtoken');
const { isMobileRole } = require('../middleware/mobileRole');
const {
  tokenMobileSessionVersion,
} = require('../services/mobileSession');

function authenticateSocket(socket, jwtSecret) {
  // An app's connection names its account with its sign-in token, and that
  // token decides. The dashboard session is the fallback for a connection
  // without one (the dashboard sends none): the web app served beside the
  // dashboard carries the dashboard's cookie along, and judging the app by
  // that cookie refused its connection and signed the app out at once.
  const token = socket.handshake?.auth?.token;
  if (!token) {
    const admin = socket.request?.session?.admin;
    if (admin?.id && admin.role === 'admin') {
      return {
        id: admin.id,
        role: 'admin',
        sessionVersion: admin.sessionVersion ?? 0,
      };
    }
    throw new Error('Authentication required');
  }

  try {
    const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    if (!isMobileRole(decoded.role)) throw new Error('Invalid mobile role');

    const sessionVersion =
      tokenMobileSessionVersion(
        decoded.sessionVersion,
      );

    if (sessionVersion === null) {
      throw new Error(
        'Invalid session version',
      );
    }

    const identity = {
      id: decoded.id,
      role: decoded.role,
    };

    // Preserve historical identity shape for old JWTs.
    if (
      decoded.sessionVersion
      !== undefined
    ) {
      identity.sessionVersion =
        sessionVersion;
    }

    if (Number.isFinite(decoded.exp)) {
      identity.expiresAt =
        decoded.exp * 1000;
    }

    return identity;
  } catch {
    throw new Error('Invalid authentication');
  }
}

module.exports = authenticateSocket;
