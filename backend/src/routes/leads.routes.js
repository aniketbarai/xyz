import { Router } from 'express';
import {
  listLeads,
  createLeadHandler,
  updateLeadHandler,
  deleteLeadHandler,
} from '../controllers/leads.controller.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

// Lead records live in the authenticated Google account's App Data Folder.
router.use(requireAuth);
router.use(rateLimit({ windowMs: 60_000, max: 120 }));

router.get('/', listLeads);
router.post('/', createLeadHandler);
router.put('/:id', updateLeadHandler);
router.delete('/:id', deleteLeadHandler);

export default router;
