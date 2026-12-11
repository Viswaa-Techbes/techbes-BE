const express = require('express');
const router = express.Router();
const tripControllerV2 = require('../../controllers/v2/tripControllerV2');
const { authenticate, requireRoles } = require('../../middlewares/auth');

router.use(authenticate);

router.get('/active', requireRoles('technician', 'manager', 'admin'), tripControllerV2.getActiveTrip);
router.get('/', requireRoles('technician', 'manager', 'admin'), tripControllerV2.listTrips);
router.post('/start', requireRoles('technician', 'manager', 'admin'), tripControllerV2.startTrip);
router.post('/:id/end', requireRoles('technician', 'manager', 'admin'), tripControllerV2.endTrip);

module.exports = router;
