import { asyncHandler } from '../utils/errors.js';
import {
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/dataStore.js';

export const getMyNotifications = asyncHandler(async (req, res) => {
  const result = await listNotificationsForUser(req.user.id);
  res.json(result);
});

export const markOneRead = asyncHandler(async (req, res) => {
  const notification = await markNotificationRead({
    notificationId: req.params.id,
    userId: req.user.id,
  });
  res.json({ notification });
});

export const markAllRead = asyncHandler(async (req, res) => {
  await markAllNotificationsRead(req.user.id);
  res.json({ ok: true });
});
