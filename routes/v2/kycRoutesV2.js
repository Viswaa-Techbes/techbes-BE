const express = require('express');
const controller = require('../../controllers/v2/kycControllerV2');
const { authenticate, requireRoles } = require('../../middlewares/auth');
const rateLimit = require('../../middlewares/rateLimit');

const router = express.Router();

// ─── Public Applicant Route (no auth required, rate-limited) ──────────────────
router.post(
  '/apply',
  rateLimit({ windowMs: 15 * 60_000, max: 10, keyPrefix: 'kyc-apply', message: 'Too many KYC applications. Please try again later.' }),
  controller.applyKyc
);

// Authenticate all remaining routes
router.use(authenticate);

// ─── Technician Routes ────────────────────────────────────────────────────────
router.get('/me', requireRoles('technician', 'manager', 'admin'), controller.getMyKyc);
router.put('/submit', requireRoles('technician', 'manager'), controller.submitKyc);

// ─── Admin/Manager Routes ─────────────────────────────────────────────────────
router.get('/admin/all', requireRoles('admin', 'manager'), controller.getAllKyc);
router.get('/admin/pending', requireRoles('admin', 'manager'), controller.getPendingKyc);
router.put('/admin/:id/approve', requireRoles('admin', 'manager'), controller.approveKyc);
router.put('/admin/:id/reject', requireRoles('admin', 'manager'), controller.rejectKyc);

module.exports = router;
