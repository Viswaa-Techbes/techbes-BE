const express = require('express');
const router = express.Router();
const amcController = require('../../controllers/v2/amcControllerV2');
const { authenticate, requireRoles } = require('../../middlewares/auth');

router.use(authenticate);

// Customer specific
router.post('/purchase', amcController.purchaseAmc);
router.get('/customer/contracts', amcController.getCustomerContracts);

// Technician specific
router.get('/technician/visits', amcController.getTechnicianVisits);

// Admin/Manager dashboard/analytics & management
router.get('/dashboard', requireRoles('admin', 'manager'), amcController.getDashboardStats);
router.get('/contracts', requireRoles('admin', 'manager'), amcController.getContracts);
router.get('/contracts/:id', requireRoles('admin', 'manager', 'technician', 'client', 'resident', 'association'), amcController.getContractById);
router.put('/contracts/:id', requireRoles('admin', 'manager'), amcController.updateContract);
router.delete('/contracts/:id', requireRoles('admin'), amcController.deleteContract);

// Visits scheduling
router.post('/contracts/:id/schedule', requireRoles('admin', 'manager'), amcController.scheduleVisit);
router.post('/contracts/:id/reschedule', requireRoles('admin', 'manager'), amcController.rescheduleVisit);
router.post('/contracts/:id/cancel-visit', requireRoles('admin', 'manager'), amcController.cancelVisit);
router.post('/contracts/:id/complete-visit', requireRoles('admin', 'manager', 'technician'), amcController.completeVisit);
router.post('/contracts/:id/renew', requireRoles('admin', 'manager', 'client', 'resident', 'association'), amcController.renewContract);

module.exports = router;
