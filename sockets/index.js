import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { verifyAuthToken, sanitizeUser } from '../utils/authHelpers.js';
import {
  findUserById,
  getBookingById,
  getProviderProfileByUserId,
} from '../services/dataStore.js';
import { ROLES } from '../utils/constants.js';

let ioInstance = null;

export function getSocketIO() {
  return ioInstance;
}

export function attachSocketServer(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (env.frontendOrigins.includes(origin) || !env.isProduction) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by Socket.IO CORS'), false);
      },
      credentials: true,
    },
  });

  // Authenticate every socket handshake via JWT
  ioInstance.use(async (socket, next) => {
    try {
      const authHeader = socket.handshake.headers?.authorization || '';
      const rawToken =
        socket.handshake.auth?.token ||
        (authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '');

      if (!rawToken) {
        return next(new Error('UNAUTHORIZED: Authentication token required.'));
      }

      const decoded = verifyAuthToken(rawToken, env.jwtSecret);
      const user = await findUserById(decoded.sub);
      if (!user) {
        return next(new Error('UNAUTHORIZED: User account not found.'));
      }
      if (Number(decoded.tokenVersion ?? 0) !== Number(user.tokenVersion ?? 0)) {
        return next(new Error('UNAUTHORIZED: Session invalidated.'));
      }

      socket.user = sanitizeUser(user);
      return next();
    } catch {
      return next(new Error('UNAUTHORIZED: Invalid or expired token.'));
    }
  });

  ioInstance.on('connection', (socket) => {
    // Server-controlled room membership derived strictly from verified JWT identity
    socket.join(`user:${socket.user.id}`);
    socket.join(`role:${socket.user.role}`);

    socket.on('booking:join', async ({ bookingId } = {}, ack) => {
      try {
        if (!bookingId) {
          ack?.({ ok: false, error: 'bookingId is required.' });
          return;
        }
        const booking = await getBookingById(bookingId);
        if (!booking) {
          ack?.({ ok: false, error: 'Booking not found.' });
          return;
        }

        let allowed = false;
        if (socket.user.role === ROLES.ADMIN) {
          allowed = true;
        } else if (
          socket.user.role === ROLES.CUSTOMER &&
          String(booking.customerId) === String(socket.user.id)
        ) {
          allowed = true;
        } else if (socket.user.role === ROLES.PROVIDER) {
          const profile = await getProviderProfileByUserId(socket.user.id);
          if (
            String(booking.providerUserId) === String(socket.user.id) ||
            (profile && String(booking.providerProfileId) === String(profile._id))
          ) {
            allowed = true;
          }
        }

        if (!allowed) {
          socket.emit('socket:error', {
            code: 'FORBIDDEN_ROOM',
            message: 'Access denied to booking room.',
          });
          ack?.({ ok: false, error: 'Forbidden' });
          return;
        }

        socket.join(`booking:${bookingId}`);
        ack?.({ ok: true, room: `booking:${bookingId}` });
      } catch {
        ack?.({ ok: false, error: 'Failed to join booking room.' });
      }
    });

    socket.on('booking:leave', ({ bookingId } = {}) => {
      if (bookingId) {
        socket.leave(`booking:${bookingId}`);
      }
    });
  });

  return ioInstance;
}
