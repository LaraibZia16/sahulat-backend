import { createNotificationRecord } from './dataStore.js';
import { getSocketIO } from '../sockets/index.js';

/**
 * Persists a notification in the database BEFORE emitting via Socket.IO
 * so missed notifications during disconnects are always recoverable on reconnect.
 */
export async function persistAndEmitNotification({
  userId,
  type,
  title,
  message,
  relatedEntityId = '',
  relatedRoute = '',
  socketEvent = null,
  socketPayload = null,
}) {
  if (!userId) return null;

  const notification = await createNotificationRecord({
    userId,
    type,
    title,
    message,
    relatedEntityId,
    relatedRoute,
  });

  const io = getSocketIO();
  if (io && notification) {
    io.to(`user:${String(userId)}`).emit('notification:new', notification);
    if (socketEvent && socketPayload) {
      io.to(`user:${String(userId)}`).emit(socketEvent, socketPayload);
    }
  }

  return notification;
}

export function emitBookingUpdateToRoom(booking) {
  const io = getSocketIO();
  if (!io || !booking) return;
  const payload = {
    bookingId: String(booking._id),
    trackingNumber: booking.trackingNumber,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    statusHistory: booking.statusHistory,
    updatedAt: booking.updatedAt,
  };
  io.to(`booking:${String(booking._id)}`).emit('booking:updated', payload);
  if (booking.customerId) {
    io.to(`user:${String(booking.customerId)}`).emit('booking:updated', payload);
  }
  if (booking.providerUserId) {
    io.to(`user:${String(booking.providerUserId)}`).emit('booking:updated', payload);
  }
  io.to('role:Admin').emit('booking:updated', payload);
}
