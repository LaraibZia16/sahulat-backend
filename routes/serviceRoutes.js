import { Router } from 'express';
import {
  getCatalogue,
  getMarketplaceHighlights,
  getPlatformMeta,
  getServiceDetail,
} from '../controllers/serviceController.js';

const router = Router();

router.get('/', getCatalogue);
router.get('/highlights', getMarketplaceHighlights);
router.get('/meta', getPlatformMeta);
router.get('/:serviceId', getServiceDetail);

export default router;
