import { Router } from 'express';
import { z } from 'zod';
import {
  getMatchBalls,
  getMatches,
  simulateMatchStep,
} from '../controllers/match.controller.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const matchIdParamSchema = z.object({
  id: z.string().uuid('Match ID must be a valid UUID'),
});

const nonNegativeIntQuery = (defaultValue, min, max) =>
  z.preprocess(
    (val) => {
      if (val === undefined || val === '') {
        return defaultValue;
      }
      if (typeof val === 'string' && !/^\d+$/.test(val)) {
        return Number.NaN;
      }
      return Number(val);
    },
    max !== undefined
      ? z.number().int().min(min).max(max)
      : z.number().int().min(min)
  );

const ballsQuerySchema = z.object({
  since: nonNegativeIntQuery(0, 0),
  limit: nonNegativeIntQuery(100, 1, 500),
});

router.get('/', getMatches);
router.get(
  '/:id/balls',
  validate(matchIdParamSchema, 'params'),
  validate(ballsQuerySchema, 'query'),
  getMatchBalls
);
router.post(
  '/:id/simulate',
  authenticateUser,
  authorizeRoles('ADMIN'),
  validate(matchIdParamSchema, 'params'),
  simulateMatchStep
);

export default router;
