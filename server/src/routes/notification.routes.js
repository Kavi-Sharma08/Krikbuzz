import { Router } from 'express';
import { z } from 'zod';
import {
  getInAppNotifications,
  getMyPushSubscriptions,
  getPushPublicKey,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  removeInAppNotification,
  subscribePush,
  unsubscribePush,
} from '../controllers/notification.controller.js';
import { authenticateUser } from '../middleware/auth.js';
import { pushSubscribeRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const subscriptionBodySchema = z.object({
  endpoint: z.string().url('Valid push endpoint URL is required'),
  keys: z.object({
    p256dh: z.string().min(1, 'p256dh key is required'),
    auth: z.string().min(1, 'auth secret is required'),
  }),
});

const subscribeSchema = z.union([
  subscriptionBodySchema,
  z.object({ subscription: subscriptionBodySchema }),
]);

const unsubscribeSchema = z.object({
  endpoint: z.string().url('Valid push endpoint URL is required'),
});

const notificationIdParamSchema = z.object({
  id: z.string().uuid('Notification ID must be a valid UUID'),
});

const inAppQuerySchema = z.object({
  cursor: z.string().uuid('cursor must be a valid UUID').optional(),
  limit: z.preprocess(
    (val) => {
      if (val === undefined || val === '') return 10;
      if (typeof val === 'string' && !/^\d+$/.test(val)) return Number.NaN;
      return Number(val);
    },
    z.number().int().min(1).max(20)
  ),
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

router.get('/vapid-public-key', getPushPublicKey);

router.post(
  '/subscribe',
  authenticateUser,
  pushSubscribeRateLimiter,
  validate(subscribeSchema),
  subscribePush
);

router.post(
  '/unsubscribe',
  authenticateUser,
  pushSubscribeRateLimiter,
  validate(unsubscribeSchema),
  unsubscribePush
);

router.get('/subscriptions', authenticateUser, getMyPushSubscriptions);

router.get(
  '/in-app',
  authenticateUser,
  validate(inAppQuerySchema, 'query'),
  getInAppNotifications
);

router.get(
  '/in-app/unread-count',
  authenticateUser,
  getUnreadNotificationCount
);

router.patch(
  '/in-app/read-all',
  authenticateUser,
  markAllNotificationsRead
);

router.patch(
  '/in-app/:id/read',
  authenticateUser,
  validate(notificationIdParamSchema, 'params'),
  markNotificationRead
);

router.delete(
  '/in-app/:id',
  authenticateUser,
  validate(notificationIdParamSchema, 'params'),
  removeInAppNotification
);

export default router;
