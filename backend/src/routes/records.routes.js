import { Router } from 'express';
import {
  listRecords,
  createRecordHandler,
  updateRecordHandler,
  deleteRecordHandler,
} from '../controllers/records.controller.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Records are private to the authenticated Google account's App Data Folder.
router.use(requireAuth);

router.get('/', listRecords);
router.post('/', createRecordHandler);
router.put('/:id', updateRecordHandler);
router.delete('/:id', deleteRecordHandler);

export default router;
