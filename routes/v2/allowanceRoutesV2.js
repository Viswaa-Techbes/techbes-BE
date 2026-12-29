const express = require('express');
const router = express.Router();
const allowanceController = require('../../controllers/v2/allowanceControllerV2');
const { authenticate, requireRoles } = require('../../middlewares/auth');

router.use(authenticate);

// Employee endpoints (submitMyAllowanceEntry strictly enforces travelAllowanceEnabled)
router.get('/config', allowanceController.getMyAllowanceConfig);
router.get('/my', allowanceController.getMyAllowanceRegister);
router.post('/my', allowanceController.submitMyAllowanceEntry);
router.put('/my/:date', allowanceController.submitMyAllowanceEntry);

// Admin aliases under /api/v2/allowances/admin/* as well as /api/v2/admin/allowances/*
router.get('/admin/employees', requireRoles('admin'), allowanceController.listEmployeesForAllowances);
router.patch('/admin/employees/:id/toggle', requireRoles('admin'), allowanceController.toggleEmployeeTravelAllowance);
router.get('/admin/register', requireRoles('admin'), allowanceController.getAdminAllowanceRegister);
router.put('/admin/entry', requireRoles('admin'), allowanceController.upsertAdminAllowanceEntry);
router.patch('/admin/entry/:id/status', requireRoles('admin'), allowanceController.updateAllowanceEntryStatus);
router.get('/admin/export', requireRoles('admin'), allowanceController.exportAllowanceWorkbook);
router.get('/admin/config', requireRoles('admin'), allowanceController.getAllowanceConfigAdmin);
router.patch('/admin/config', requireRoles('admin'), allowanceController.updateAllowanceConfigAdmin);

module.exports = router;
