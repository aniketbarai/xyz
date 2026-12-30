import { Router } from 'express';
import { getProfile, postProfile, getFiles } from '../controllers/storage.controller.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Every storage route requires a validated, freshly-refreshed Google session.
router.use(requireAuth);

router.get('/profile', getProfile);
router.post('/profile', postProfile);
router.get('/files', getFiles);

export default router;
