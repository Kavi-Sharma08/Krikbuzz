import { PredictionBucket } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import {
  askMatch,
  createMatchPrediction,
  getCommentary,
  getLeaderboard,
  getMatchBalls,
  getMatchChat,
  getMatchDetails,
  getMatches,
  getMatchInningsSummary,
  getMatchPredictionContext,
  getMyMatchPredictions,
  getOvers,
  getScorecard,
  getSquad,
  postMatchChat,
  restartMatch,
  simulateMatchStep,
  startMatch,
  triggerCommentaryBackfill,
} from '../controllers/match.controller.js';
import { MAX_ASK_QUESTION_LENGTH } from '../services/askMatch.service.js';
import { MAX_CHAT_MESSAGE_LENGTH } from '../services/chat.service.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { askRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const matchIdParamSchema = z.object({
  id: z.string().uuid('Match ID must be a valid UUID'),
});

const matchInningsParamSchema = z.object({
  id: z.string().uuid('Match ID must be a valid UUID'),
  inningsId: z.string().uuid('Innings ID must be a valid UUID'),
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

const optionalPositiveIntQuery = z.preprocess(
  (val) => {
    if (val === undefined || val === '') {
      return null;
    }
    if (typeof val === 'string' && !/^\d+$/.test(val)) {
      return Number.NaN;
    }
    return Number(val);
  },
  z.number().int().min(1).nullable()
);

const ballsQuerySchema = z.object({
  since: nonNegativeIntQuery(0, 0),
  before: optionalPositiveIntQuery,
  limit: nonNegativeIntQuery(100, 1, 500),
});

const oversQuerySchema = z.object({
  inningsNumber: optionalPositiveIntQuery,
});

const chatQuerySchema = z.object({
  before: z.string().uuid('before must be a valid UUID').optional(),
  limit: nonNegativeIntQuery(50, 1, 100),
});

const createChatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message text is required')
    .max(
      MAX_CHAT_MESSAGE_LENGTH,
      `Message must not exceed ${MAX_CHAT_MESSAGE_LENGTH} characters`
    ),
});

const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(
      MAX_ASK_QUESTION_LENGTH,
      `Question must not exceed ${MAX_ASK_QUESTION_LENGTH} characters`
    ),
});

const createPredictionSchema = z
  .object({
    inningsId: z.string().uuid('inningsId must be a valid UUID').optional(),
    innings: z.string().uuid('innings must be a valid UUID').optional(),
    overNumber: z.number().int().min(0).max(19).optional(),
    over: z.number().int().min(0).max(19).optional(),
    bucket: z.enum(Object.values(PredictionBucket)),
  })
  .superRefine((data, ctx) => {
    if (!data.inningsId && !data.innings) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['inningsId'],
        message: 'inningsId is required',
      });
    }
    if (data.overNumber === undefined && data.over === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['overNumber'],
        message: 'overNumber is required',
      });
    }
  })
  .transform((data) => ({
    inningsId: data.inningsId ?? data.innings,
    overNumber: data.overNumber ?? data.over,
    bucket: data.bucket,
  }));

router.get('/', getMatches);
router.get('/:id', validate(matchIdParamSchema, 'params'), getMatchDetails);
router.get('/:id/squad', validate(matchIdParamSchema, 'params'), getSquad);
router.get('/:id/scorecard', validate(matchIdParamSchema, 'params'), getScorecard);
router.get(
  '/:id/overs',
  validate(matchIdParamSchema, 'params'),
  validate(oversQuerySchema, 'query'),
  getOvers
);
router.get(
  '/:id/predictions/context',
  validate(matchIdParamSchema, 'params'),
  getMatchPredictionContext
);
router.get(
  '/:id/predictions',
  authenticateUser,
  authorizeRoles('FAN', 'ADMIN'),
  validate(matchIdParamSchema, 'params'),
  getMyMatchPredictions
);
router.post(
  '/:id/predictions',
  authenticateUser,
  authorizeRoles('FAN'),
  validate(matchIdParamSchema, 'params'),
  validate(createPredictionSchema),
  createMatchPrediction
);
router.get(
  '/:id/leaderboard',
  authenticateUser,
  authorizeRoles('FAN', 'ADMIN'),
  validate(matchIdParamSchema, 'params'),
  getLeaderboard
);
router.get(
  '/:id/chat',
  authenticateUser,
  authorizeRoles('FAN', 'ADMIN'),
  validate(matchIdParamSchema, 'params'),
  validate(chatQuerySchema, 'query'),
  getMatchChat
);
router.post(
  '/:id/chat',
  authenticateUser,
  authorizeRoles('FAN', 'ADMIN'),
  validate(matchIdParamSchema, 'params'),
  validate(createChatSchema),
  postMatchChat
);
router.get(
  '/:id/balls',
  validate(matchIdParamSchema, 'params'),
  validate(ballsQuerySchema, 'query'),
  getMatchBalls
);
router.get(
  '/:id/innings/:inningsId/summary',
  validate(matchInningsParamSchema, 'params'),
  getMatchInningsSummary
);
router.get(
  '/:id/commentary',
  validate(matchIdParamSchema, 'params'),
  validate(ballsQuerySchema, 'query'),
  getCommentary
);
router.post(
  '/:id/commentary/backfill',
  authenticateUser,
  authorizeRoles('ADMIN'),
  validate(matchIdParamSchema, 'params'),
  triggerCommentaryBackfill
);
router.post(
  '/:id/ask',
  authenticateUser,
  authorizeRoles('FAN', 'ADMIN'),
  askRateLimiter,
  validate(matchIdParamSchema, 'params'),
  validate(askMatchSchema),
  askMatch
);
router.post(
  '/:id/simulate',
  authenticateUser,
  authorizeRoles('ADMIN'),
  validate(matchIdParamSchema, 'params'),
  simulateMatchStep
);
router.post(
  '/:id/restart',
  authenticateUser,
  authorizeRoles('ADMIN'),
  validate(matchIdParamSchema, 'params'),
  restartMatch
);
router.post(
  '/:id/start',
  authenticateUser,
  authorizeRoles('ADMIN'),
  validate(matchIdParamSchema, 'params'),
  startMatch
);

export default router;
