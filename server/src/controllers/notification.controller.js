import {
  deleteInAppNotification,
  getInAppUnreadCount,
  getVapidPublicKey,
  listInAppNotifications,
  listUserSubscriptions,
  markAllInAppNotificationsRead,
  markInAppNotificationRead,
  removePushSubscription,
  savePushSubscription,
} from '../services/notification.service.js';
import { sendSuccess } from '../utils/response.js';

export async function getPushPublicKey(req, res) {
  const publicKey = getVapidPublicKey();
  return sendSuccess(res, { publicKey });
}

export async function subscribePush(req, res) {
  const subscription = await savePushSubscription({
    userId: req.user.id,
    subscription: req.body?.subscription ?? req.body,
    userAgent: req.get('user-agent') || null,
  });
  return sendSuccess(res, { subscription }, 201);
}

export async function unsubscribePush(req, res) {
  const endpoint = req.body?.endpoint;
  const result = await removePushSubscription({
    userId: req.user.id,
    endpoint,
  });
  return sendSuccess(res, result);
}

export async function getMyPushSubscriptions(req, res) {
  const subscriptions = await listUserSubscriptions(req.user.id);
  return sendSuccess(res, { subscriptions });
}

export async function getInAppNotifications(req, res) {
  const { cursor, limit, unreadOnly } = req.validatedQuery;
  const result = await listInAppNotifications(req.user.id, {
    cursor,
    limit,
    unreadOnly,
  });
  return sendSuccess(res, result);
}

export async function getUnreadNotificationCount(req, res) {
  const unreadCount = await getInAppUnreadCount(req.user.id);
  return sendSuccess(res, { unreadCount });
}

export async function markNotificationRead(req, res) {
  const { id } = req.params;
  const result = await markInAppNotificationRead(req.user.id, id);
  return sendSuccess(res, result);
}

export async function markAllNotificationsRead(req, res) {
  const result = await markAllInAppNotificationsRead(req.user.id);
  return sendSuccess(res, result);
}

export async function removeInAppNotification(req, res) {
  const { id } = req.params;
  const result = await deleteInAppNotification(req.user.id, id);
  return sendSuccess(res, result);
}
