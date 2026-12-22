import { Router } from 'express';
import healthRouter from './health.routes.js';
import matchRouter from './match.routes.js';

const router = Router();

router.use('/health', healthRouter);
router.use('/matches', matchRouter);

export default router;
