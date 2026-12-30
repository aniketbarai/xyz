import { Router } from 'express';
import {
  googleStart,
  googleCallback,
  me,
  logout,
  disconnect,
} from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

const authLimiter = rateLimit({ windowMs: 5 * 60 * 1000, max: 60 });

router.get('/google', authLimiter, googleStart);
router.get('/google/callback', authLimiter, googleCallback);
router.get('/me', me);
router.post('/logout', logout);
router.post('/disconnect', requireAuth, disconnect);

export default router;
