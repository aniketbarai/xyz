import { Router } from 'express';
import {
  getStatus,
  checkStorage,
  listFiles,
  backup,
  getStorage as getStorageOverview,
} from '../controllers/backup.controller.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

// Backup operations are expensive; keep them well below abusive volumes.
const backupMutationLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

// Every backup route requires a validated, freshly-refreshed Google session.
router.use(requireAuth);

router.get('/status', getStatus);
router.get('/storage', getStorageOverview);
router.post('/check', backupMutationLimiter, checkStorage);
router.get('/files', listFiles);
router.post('/now', backupMutationLimiter, backup);

export default router;
