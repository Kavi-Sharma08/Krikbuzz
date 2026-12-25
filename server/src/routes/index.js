import { Router } from 'express';
import authRouter from './auth.routes.js';
import healthRouter from './health.routes.js';
import matchRouter from './match.routes.js';
import notificationRouter from './notification.routes.js';

const router = Router();

router.use('/health', healthRouter);
router.use('/auth', authRouter);
router.use('/matches', matchRouter);
router.use('/notifications', notificationRouter);

export default router;
