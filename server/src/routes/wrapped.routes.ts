import { Router, Request, Response } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { wrappedService, WrappedPeriod, isWrappedActive, canViewWrapped } from '../services/wrapped.service';

const router = Router();

router.use(authenticate);

/**
 * ERP Wrapped rankings — admins plus a short list of named viewers (see canViewWrapped).
 * GET /api/wrapped?period=month|year|all
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    if (!req.user || !(await canViewWrapped(req.user.userId, req.user.role))) {
      res.status(403).json({ success: false, message: 'You do not have access to ERP Wrapped' });
      return;
    }
    if (!isWrappedActive()) {
      res.status(410).json({ success: false, message: 'ERP Wrapped is no longer active' });
      return;
    }
    const raw = String(req.query.period || 'year');
    const period: WrappedPeriod = raw === 'month' || raw === 'all' ? raw : 'year';
    const data = await wrappedService.getWrapped(period);
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching wrapped rankings:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch wrapped rankings' });
  }
});

export default router;
