const mongoose = require('mongoose');
const TripLog = require('../../models/TripLog');
const Expense = require('../../models/Expense');
const SystemSetting = require('../../models/SystemSetting');
const Job = require('../../models/Job');
const User = require('../../models/User');
const { isTechnicianOnJob } = require('../../utils/jobTeamHelper');

function parseLoc(loc) {
  if (!loc || typeof loc !== 'object') return {};
  return {
    lat: loc.lat !== undefined && loc.lat !== null ? Number(loc.lat) : null,
    lng: loc.lng !== undefined && loc.lng !== null ? Number(loc.lng) : null,
    address: typeof loc.address === 'string' ? loc.address.trim() : '',
  };
}

async function getActiveTrip(req, res, next) {
  try {
    const ratePerKm = await SystemSetting.getTravelRatePerKm();
    const activeTrip = await TripLog.findOne({
      technicianId: req.user.id,
      status: 'active',
    })
      .sort({ createdAt: -1 })
      .populate('jobId', 'bookingNumber title customerName address')
      .lean();

    return res.json({
      success: true,
      data: activeTrip,
      ratePerKm,
    });
  } catch (err) {
    next(err);
  }
}

async function listTrips(req, res, next) {
  try {
    const query = {};
    if (req.user.role === 'technician') {
      query.technicianId = req.user.id;
    } else if (req.query.technicianId) {
      query.technicianId = req.query.technicianId;
    }
    if (req.query.jobId) {
      query.jobId = req.query.jobId;
    }

    const trips = await TripLog.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('technicianId', 'name mobileNumber')
      .populate('jobId', 'bookingNumber title customerName')
      .populate('expenseId', 'status amount')
      .lean();

    const ratePerKm = await SystemSetting.getTravelRatePerKm();
    return res.json({ success: true, data: trips, ratePerKm });
  } catch (err) {
    next(err);
  }
}

async function startTrip(req, res, next) {
  try {
    if (req.user.role !== 'admin') {
      const emp = await User.findById(req.user.id).select('travelAllowanceEnabled').lean();
      if (!emp || !emp.travelAllowanceEnabled) {
        return res.status(403).json({
          success: false,
          code: 'TRAVEL_ALLOWANCE_DISABLED',
          message: 'Travel allowance submission is disabled for your account. Please contact Admin.',
        });
      }
    }

    const { jobId, workOrderId, taskId, fromLocation, toLocation, startKm, startMeterPhotoUrl, startLocation } = req.body;
    const resolvedJobId = (jobId || workOrderId || taskId || '').toString().trim();

    if (!resolvedJobId || !mongoose.Types.ObjectId.isValid(resolvedJobId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid Job / Work Order (jobId) is mandatory to start a trip and book travel allowance.',
      });
    }

    if (startKm === undefined || startKm === null || Number.isNaN(Number(startKm)) || Number(startKm) < 0) {
      return res.status(400).json({ success: false, message: 'Valid start odometer KM is required' });
    }
    if (!startMeterPhotoUrl || typeof startMeterPhotoUrl !== 'string' || !startMeterPhotoUrl.trim()) {
      return res.status(400).json({ success: false, message: 'Start trip meter photo is required' });
    }

    const existingActive = await TripLog.findOne({ technicianId: req.user.id, status: 'active' });
    if (existingActive) {
      return res.status(400).json({
        success: false,
        message: 'You already have an active trip in progress. Please end it before starting a new one.',
        data: existingActive,
      });
    }

    const job = await Job.findById(resolvedJobId)
      .select('_id assignedTechnician leadTechnicianId assignedTechnicians technicianId')
      .lean();
    if (!job) {
      return res.status(400).json({ success: false, message: 'Linked Job / Work Order not found in system' });
    }
    if (req.user.role === 'technician' && !isTechnicianOnJob(job, req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'You are not assigned to the selected Job / Work Order',
      });
    }

    const parsedStartLoc = parseLoc(startLocation);
    const ratePerKm = await SystemSetting.getTravelRatePerKm();

    const trip = await TripLog.create({
      technicianId: req.user.id,
      jobId: job._id,
      fromLocation: (fromLocation || parsedStartLoc.address || '').trim(),
      toLocation: (toLocation || '').trim(),
      startKm: Number(startKm),
      startMeterPhotoUrl: startMeterPhotoUrl.trim(),
      startLocation: parsedStartLoc,
      startedAt: new Date(),
      ratePerKm,
      status: 'active',
    });

    return res.status(201).json({
      success: true,
      message: 'Trip started successfully',
      data: trip,
      ratePerKm,
    });
  } catch (err) {
    next(err);
  }
}

async function endTrip(req, res, next) {
  try {
    if (req.user.role !== 'admin') {
      const emp = await User.findById(req.user.id).select('travelAllowanceEnabled').lean();
      if (!emp || !emp.travelAllowanceEnabled) {
        return res.status(403).json({
          success: false,
          code: 'TRAVEL_ALLOWANCE_DISABLED',
          message: 'Travel allowance submission is disabled for your account. Please contact Admin.',
        });
      }
    }

    const { id } = req.params;
    const { endKm, endMeterPhotoUrl, endLocation, toLocation, jobId } = req.body;

    const trip = await TripLog.findById(id);
    if (!trip) {
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }
    if (req.user.role === 'technician' && trip.technicianId.toString() !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to end this trip' });
    }
    if (trip.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Trip is already completed or cancelled' });
    }

    const effectiveJobId = trip.jobId || (jobId && mongoose.Types.ObjectId.isValid(String(jobId)) ? jobId : null);
    if (!effectiveJobId) {
      return res.status(400).json({
        success: false,
        message: 'A valid Job / Work Order (jobId) is mandatory to book travel allowance.',
      });
    }
    const linkedJob = await Job.findById(effectiveJobId).select('_id').lean();
    if (!linkedJob) {
      return res.status(400).json({ success: false, message: 'Linked Job / Work Order not found in system' });
    }
    if (!trip.jobId) {
      trip.jobId = linkedJob._id;
    }

    const numericEndKm = Number(endKm);
    if (endKm === undefined || endKm === null || Number.isNaN(numericEndKm) || numericEndKm < trip.startKm) {
      return res.status(400).json({
        success: false,
        message: `End KM must be greater than or equal to Start KM (${trip.startKm})`,
      });
    }
    if (!endMeterPhotoUrl || typeof endMeterPhotoUrl !== 'string' || !endMeterPhotoUrl.trim()) {
      return res.status(400).json({ success: false, message: 'End trip meter photo is required' });
    }

    const parsedEndLoc = parseLoc(endLocation);
    const finalToLocation = (toLocation || trip.toLocation || parsedEndLoc.address || '').trim();
    const finalFromLocation = (trip.fromLocation || trip.startLocation?.address || '').trim();
    const totalKm = Math.max(0, Number((numericEndKm - trip.startKm).toFixed(2)));
    const ratePerKm = trip.ratePerKm || (await SystemSetting.getTravelRatePerKm());
    const allowanceAmount = Math.round(totalKm * ratePerKm * 100) / 100;

    trip.endKm = numericEndKm;
    trip.endMeterPhotoUrl = endMeterPhotoUrl.trim();
    trip.endLocation = parsedEndLoc;
    trip.toLocation = finalToLocation;
    trip.endedAt = new Date();
    trip.totalKm = totalKm;
    trip.ratePerKm = ratePerKm;
    trip.allowanceAmount = allowanceAmount;
    trip.status = 'completed';

    const routeDesc =
      finalFromLocation || finalToLocation
        ? ` (${finalFromLocation || 'Start'} -> ${finalToLocation || 'Destination'})`
        : '';

    const expense = await Expense.create({
      description: `Travel Allowance: ${totalKm} km @ ₹${ratePerKm}/km${routeDesc}`,
      category: 'Travel Allowance',
      amount: allowanceAmount,
      technicianId: trip.technicianId,
      jobId: trip.jobId || undefined,
      receiptUrl: trip.endMeterPhotoUrl,
      status: 'pending',
      tripId: trip._id,
      startKm: trip.startKm,
      endKm: trip.endKm,
      totalKm,
      ratePerKm,
      startMeterPhotoUrl: trip.startMeterPhotoUrl,
      endMeterPhotoUrl: trip.endMeterPhotoUrl,
      fromLocation: finalFromLocation,
      toLocation: finalToLocation,
    });

    trip.expenseId = expense._id;
    await trip.save();

    const io = req.app.get('io') || global._socketIo;
    if (io) {
      io.to('admin_room').emit('newExpenseSubmission', {
        expenseId: expense._id,
        technicianId: trip.technicianId.toString(),
        amount: allowanceAmount,
        description: expense.description,
        category: 'Travel Allowance',
      });
    }

    return res.json({
      success: true,
      message: `Trip completed (${totalKm} km). Travel allowance of ₹${allowanceAmount} submitted for approval.`,
      data: {
        trip,
        expense,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getActiveTrip,
  listTrips,
  startTrip,
  endTrip,
};
