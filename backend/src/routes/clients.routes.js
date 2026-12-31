import { Router } from 'express';
import {
  listClients,
  createClientHandler,
  updateClientHandler,
  deleteClientHandler,
} from '../controllers/clients.controller.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

// Client records live in the authenticated Google account's App Data Folder.
router.use(requireAuth);
router.use(rateLimit({ windowMs: 60_000, max: 120 }));

router.get('/', listClients);
router.post('/', createClientHandler);
router.put('/:id', updateClientHandler);
router.delete('/:id', deleteClientHandler);

export default router;
