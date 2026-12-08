const jobServiceV2 = require('../../services/jobServiceV2');
const notificationService = require('../../services/notificationService');
const User = require('../../models/User');
const Job = require('../../models/Job');
const {
  shouldSkipCustomerPortalOtp,
  isTechnicianOnJob,
  isLeadTechnician,
  releaseTechniciansOnCompletion,
  emitToJobTechnicians,
} = require('../../utils/jobTeamHelper');

// ─── Business logic: resolve module from serviceType ──────────────────────────
function resolveModule(serviceType) {
  if (serviceType === 'installation') return 'project';
  if (serviceType === 'repair') return 'service_request';
  return 'general';
}

// ─── Create Booking ──────────────────────────────────────────────────────────
async function createBooking(req, res, next) {
  try {
    const { serviceType } = req.body;
    const module = resolveModule(serviceType);

    const job = await jobServiceV2.createBookingV2({
      ...req.body,
      module,
      clientId: req.user?.id || null,
    });

    const io = req.app.get('io');
    io.emit('newBooking', { ...(job.toObject ? job.toObject() : job), module });

    // Notify all admins
    const admins = await User.find({ role: 'admin', isDeleted: { $ne: true } }).select('_id');
    await Promise.allSettled(admins.map(admin =>
      notificationService.createNotification(
        admin._id,
        'New Booking Request',
        `New ${module === 'project' ? 'installation project' : 'service request'}: ${job.serviceName || job.title} on ${job.bookingDate || 'TBD'} at ${job.timeSlot || 'TBD'}`,
        'booking_confirmed',
        io,
        {
          bookingId: job._id ? job._id.toString() : '',
          serviceName: job.serviceName || job.title,
          date: job.bookingDate,
          timeSlot: job.timeSlot,
          address: job.location,
          module,
        }
      )
    ));

    // Notify booking client (if authenticated)
    if (req.user && req.user.id) {
      const isFree = job.price === 0;
      await notificationService.createNotification(
        req.user.id,
        isFree ? 'Booking Confirmed' : 'Booking Requested',
        isFree
          ? `Your free site survey request for ${job.serviceName || job.title} has been scheduled successfully.`
          : `Your booking request for ${job.serviceName || job.title} has been received. Please complete the advance payment to confirm the booking.`,
        isFree ? 'booking_confirmed' : 'booking_requested',
        io,
        {
          bookingId: job._id ? job._id.toString() : '',
          serviceName: job.serviceName || job.title,
          date: job.bookingDate,
          timeSlot: job.timeSlot,
          address: job.location,
        }
      );
    }
    // Trigger auto-dispatch in the background
    setImmediate(async () => {
      try {
        console.log(`[jobControllerV2] Triggering auto-dispatch for job ${job._id}`);
        const dispatchService = require('../../services/dispatchService');
        const io = req.app.get('io') || global._socketIo || null;
        const dispatchResult = await dispatchService.autoAssignTechnician(job._id, io);
        console.log(`[jobControllerV2] Dispatch result for job ${job._id}:`, dispatchResult.method || dispatchResult.reason);
      } catch (dispatchErr) {
        console.error('[jobControllerV2] Auto-dispatch failed (non-critical):', dispatchErr.message);
      }
    });

    res.status(201).json({ success: true, data: job, module });
  } catch (err) {
    next(err);
  }
}

// ─── Assign Job to Technician ────────────────────────────────────────────────
async function assignById(req, res, next) {
  try {
    const { id } = req.params;
    const { technicianId } = req.body;

    if (!technicianId) {
      return res.status(400).json({ success: false, message: 'technicianId is required' });
    }

    const job = await jobServiceV2.assignBookingV2(id, technicianId, req.user.id);
    const technician = await User.findById(technicianId).select('name email phone mobileNumber').lean();

    const io = req.app.get('io');
    io.to(technicianId).emit('bookingAssigned', job);

    // Notify technician via all channels
    await notificationService.createNotification(
      technicianId,
      'New Job Assigned',
      `You have a new service request: ${job.serviceName || job.title}${job.bookingDate ? ` on ${job.bookingDate}` : ''} at ${job.timeSlot || 'TBD'}`,
      'job_assigned_tech',
      io,
      {
        serviceName: job.serviceName || job.title,
        customerName: job.customerName,
        address: job.location,
        date: job.bookingDate,
        timeSlot: job.timeSlot,
        technicianName: technician ? technician.name : '',
      }
    );

    // Notify client that technician is assigned
    if (job.client) {
      io.to(job.client.toString()).emit('technicianAssigned', {
        jobId: job._id,
        technicianName: technician ? technician.name : '',
      });
      await notificationService.createNotification(
        job.client,
        'Technician Assigned',
        `${technician ? technician.name : 'A technician'} has been assigned to your request.`,
        'technician_assigned',
        io,
        { technicianName: technician ? technician.name : '' }
      );
    }

    if (status === 'completed' || status === 'payment_done') {
      await releaseTechniciansOnCompletion(job, io);
    }

    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

// ─── Legacy assign ────────────────────────────────────────────────────────────
async function assignBooking(req, res, next) {
  try {
    const { bookingId, technicianId } = req.body;
    const job = await jobServiceV2.assignBookingV2(bookingId, technicianId, req.user.id);

    const io = req.app.get('io');
    io.to(technicianId).emit('bookingAssigned', job);

    await notificationService.createNotification(
      technicianId,
      'New Job Assigned',
      `New job assigned: ${job.title}`,
      'job_assigned_tech',
      io,
      { serviceName: job.title, customerName: job.customerName, address: job.location }
    );

    if (status === 'completed' || status === 'payment_done') {
      await releaseTechniciansOnCompletion(job, io);
    }

    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

// ─── Accept Job (Technician) ─────────────────────────────────────────────────
async function acceptJob(req, res, next) {
  try {
    const { id } = req.params;
    const job = await jobServiceV2.acceptJobV2(id, req.user.id);

    const io = req.app.get('io');
    if (job.client) {
      io.to(job.client.toString()).emit('technicianStarted', job);
      await notificationService.createNotification(
        job.client,
        'Technician On the Way',
        'Your technician has accepted the job and is on the way.',
        'job_started',
        io,
        { jobId: job._id ? job._id.toString() : '' }
      );
    }

    res.json({ success: true, msg: 'Job started', data: job });
  } catch (err) {
    next(err);
  }
}

// ─── Update Job Status ───────────────────────────────────────────────────────
async function updateJobStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status, note } = req.body;

    const VALID_STATUSES = [
      'pending', 'otp_verified', 'not_visited', 'site_visited', 'assigned', 'accepted',
      'travelling', 'arrived', 'working', 'in_progress', 'started', 'work_uploaded',
      'completion_requested', 'approved_by_manager', 'payment_requested', 'payment_pending',
      'payment_done', 'completed', 'closed'
    ];
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: `Invalid status. Valid: ${VALID_STATUSES.join(', ')}` });
    }

    if (status === 'completed' || status === 'payment_done') {
      const targetJob = await Job.findById(id).lean();
      if (!targetJob) {
        return res.status(404).json({ success: false, message: 'Job not found' });
      }
      if (req.user?.role === 'technician' && !isLeadTechnician(targetJob, req.user.id)) {
        return res.status(403).json({
          success: false,
          message: 'Only the Lead Technician has authority to complete and close this job.',
        });
      }

      const ServiceWorksheet = require('../../models/ServiceWorksheet');
      const worksheet = await ServiceWorksheet.findOne({ jobId: id });
      if (!worksheet) {
        return res.status(400).json({ success: false, message: 'Validation failed: Digital Service Worksheet is missing. Please create and submit a worksheet first.' });
      }
      if (worksheet.status === 'draft' || worksheet.status === 'in_progress') {
        return res.status(400).json({ success: false, message: 'Validation failed: Service Worksheet must be submitted before completing the job.' });
      }
      if (!worksheet.beforePhotos || worksheet.beforePhotos.length === 0) {
        return res.status(400).json({ success: false, message: 'Validation failed: Minimum 1 before photo must be uploaded in the worksheet.' });
      }
      if (!worksheet.afterPhotos || worksheet.afterPhotos.length === 0) {
        return res.status(400).json({ success: false, message: 'Validation failed: Minimum 1 after photo must be uploaded in the worksheet.' });
      }
      if (!shouldSkipCustomerPortalOtp(targetJob) && !worksheet.completionOtpVerified) {
        return res.status(400).json({ success: false, message: 'Validation failed: Customer Portal OTP verification is required before completing this job.' });
      }
      if (!worksheet.customerSignatureUrl) {
        return res.status(400).json({ success: false, message: 'Validation failed: Customer signature must be captured in the worksheet.' });
      }
    }

    const updates = { status };
    if (status === 'in_progress' || status === 'started') updates.startedAt = new Date();
    if (status === 'completed' || status === 'payment_done') updates.completedAt = new Date();

    // Ensure Start OTP is generated & persisted when technician arrives on site
    if (['arrived', 'site_visited', 'reached'].includes(status)) {
      const existingJob = await Job.findById(id).select('startOtp client assignedTechnician').lean();
      if (existingJob && !existingJob.startOtp) {
        const bcrypt = require('bcryptjs');
        const OtpVerification = require('../../models/OtpVerification');
        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const otpHash = await bcrypt.hash(otp, 12);
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
        await OtpVerification.deleteMany({ bookingId: id, purpose: 'start_job' });
        await OtpVerification.deleteMany({ email: id.toString(), purpose: 'start_job' });
        await OtpVerification.create({
          email: id.toString(),
          otpHash,
          otp,
          purpose: 'start_job',
          bookingId: id,
          technicianId: existingJob.assignedTechnician || null,
          customerId: existingJob.client || null,
          used: false,
          expiresAt,
        });
        updates.startOtp = otp;
      }
    }

    const job = await Job.findByIdAndUpdate(id, updates, { new: true }).lean();
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });

    const io = req.app.get('io') || global._socketIo;
    const socketPayload = {
      jobId: id.toString(),
      bookingId: id.toString(),
      status,
      note: note || '',
      updatedBy: req.user?.role || 'system',
      updatedAt: new Date(),
      job,
    };

    if (io) {
      // Broadcast to admin room
      io.to('admin_room').emit('jobStatusUpdated', socketPayload);
      io.to('admin_room').emit('bookingStatusUpdated', socketPayload);

      // Broadcast to client personal room
      if (job.client) {
        io.to(job.client.toString()).emit('jobStatusUpdated', socketPayload);
        io.to(job.client.toString()).emit('bookingStatusUpdated', socketPayload);
        io.to(job.client.toString()).emit('bookingStatusUpdate', socketPayload);
      }

      // Broadcast to all assigned technicians' personal rooms
      emitToJobTechnicians(io, job, 'jobStatusUpdated', socketPayload);

      // Global broadcast
      io.emit('jobStatusUpdated', socketPayload);
      io.emit('bookingStatusUpdated', socketPayload);
    }

    // Notify client and admin on key status changes
    const clientNotifyStatuses = ['site_visited', 'reached', 'arrived', 'travelling', 'in_progress', 'started', 'completion_requested', 'completed'];
    if (job.client && clientNotifyStatuses.includes(status)) {
      const statusMessages = {
        site_visited: 'Your technician has reached your location.',
        reached: 'Your technician has reached your location.',
        arrived: 'Your technician has arrived at your location.',
        travelling: 'Your technician has started traveling to your location.',
        in_progress: 'Your service has started.',
        started: 'Your service has started.',
        completion_requested: 'Technician has requested service completion. Awaiting approval.',
        completed: 'Your service request has been successfully completed!',
      };
      const statusTitles = {
        site_visited: 'Technician Reached Location',
        reached: 'Technician Reached Location',
        arrived: 'Technician Reached Location',
        travelling: 'Technician Started Travel',
        in_progress: 'Service Started',
        started: 'Service Started',
        completion_requested: 'Service Awaiting Approval',
        completed: 'Service Completed',
      };
      await notificationService.createNotification(
        job.client,
        statusTitles[status] || 'Job Status Update',
        statusMessages[status] || `Status updated to: ${status}`,
        status === 'completed' ? 'job_completed' : 'status_update',
        io,
        { jobId: id }
      );
    }

    // Also notify admins if technician updates status
    if (req.user && req.user.role === 'technician') {
      const adminNotifyStatuses = ['started', 'in_progress', 'completion_requested', 'completed'];
      if (adminNotifyStatuses.includes(status)) {
        const admins = await User.find({ role: { $in: ['admin', 'manager'] }, isDeleted: { $ne: true } }).select('_id');
        for (const admin of admins) {
          await notificationService.createNotification(
            admin._id,
            'Job Status Updated by Technician',
            `Technician has updated job "${job.serviceName || job.title}" status to: ${status.replace(/_/g, ' ').toUpperCase()}`,
            'dispatch_update',
            io,
            { jobId: id }
          );
        }
      }
    }

    if (status === 'completed' || status === 'payment_done') {
      await releaseTechniciansOnCompletion(job, io);
    }

    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

// ─── Request Payment (Technician) ────────────────────────────────────────────
async function requestPayment(req, res, next) {
  try {
    const { id } = req.params;
    const { amount, description } = req.body;

    const job = await Job.findByIdAndUpdate(
      id,
      {
        paymentStatus: 'requested',
        status: 'payment_requested',
        ...(amount !== undefined ? { amount } : {}),
        paymentDescription: description || '',
      },
      { new: true }
    ).lean();

    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });

    const io = req.app.get('io');
    io.emit('paymentRequested', { jobId: id, amount: job.amount });

    // Notify admins
    const admins = await User.find({ role: { $in: ['admin', 'manager'] }, isDeleted: { $ne: true } }).select('_id');
    await Promise.allSettled(admins.map(a =>
      notificationService.createNotification(
        a._id,
        'Payment Request',
        `Payment of ₹${job.amount} requested for job: ${job.title}`,
        'payment_request',
        io,
        { jobId: id, amount: job.amount, customerName: job.customerName }
      )
    ));

    // Notify client
    if (job.client) {
      await notificationService.createNotification(
        job.client,
        'Payment Required',
        `Your service is complete. Payment of ₹${job.amount} is due.`,
        'payment_request',
        io,
        { jobId: id, amount: job.amount }
      );
    }

    if (status === 'completed' || status === 'payment_done') {
      await releaseTechniciansOnCompletion(job, io);
    }

    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

function getLast10Digits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function buildCustomerBookingOr(userId, userDoc) {
  const orConditions = [{ client: userId }, { userId }];
  const email = userDoc?.email ? String(userDoc.email).trim() : '';
  if (email) {
    const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    orConditions.push({ customerEmail: new RegExp(`^${escaped}$`, 'i') });
  }
  const ten = getLast10Digits(userDoc?.mobileNumber || userDoc?.phone);
  if (ten) {
    orConditions.push({ customerPhone: new RegExp(`${ten}$`) });
  }
  return orConditions;
}

function isCustomerBookingOwner(job, userId, userDoc) {
  if (!job) return false;
  const uid = String(userId);
  const clientId = job.client?._id ? String(job.client._id) : (job.client ? String(job.client) : '');
  const jobUserId = job.userId?._id ? String(job.userId._id) : (job.userId ? String(job.userId) : '');
  const jobCustomerId = job.customerId ? String(job.customerId) : '';

  if (clientId && clientId === uid) return true;
  if (jobUserId && jobUserId === uid) return true;
  if (jobCustomerId && (jobCustomerId === uid || (userDoc?.customerId && jobCustomerId === String(userDoc.customerId)))) return true;

  const userEmail = userDoc?.email ? String(userDoc.email).trim().toLowerCase() : '';
  const jobEmails = [job.customerEmail, job.email, job.client?.email]
    .filter(Boolean)
    .map((e) => String(e).trim().toLowerCase());
  if (userEmail && jobEmails.includes(userEmail)) return true;

  const userTen = getLast10Digits(userDoc?.mobileNumber || userDoc?.phone);
  const jobTens = [job.customerPhone, job.mobileNumber, job.phone, job.client?.mobileNumber, job.client?.phone]
    .map(getLast10Digits)
    .filter(Boolean);
  if (userTen && jobTens.includes(userTen)) return true;

  return false;
}

// ─── List Bookings ────────────────────────────────────────────────────────────
async function listBookings(req, res, next) {
  try {
    const { status, module: mod } = req.query;
    const query = {};
    if (status) query.status = status;
    if (mod) query.module = mod;
    if (req.user.role === 'client') {
      const userDoc = req.authUser || (await User.findById(req.user.id).select('email mobileNumber phone').lean());
      query.$or = buildCustomerBookingOr(req.user.id, userDoc);
    }
    if (req.user.role === 'technician') {
      query.$or = [
        { assignedTechnician: req.user.id },
        { leadTechnicianId: req.user.id },
        { 'assignedTechnicians.technicianId': req.user.id },
      ];
    }

    const jobs = await jobServiceV2.listJobsV2(query);
    res.json({ success: true, data: jobs });
  } catch (err) {
    next(err);
  }
}

// ─── Upload Work Proof ────────────────────────────────────────────────────────
async function uploadWork(req, res, next) {
  try {
    const { id } = req.params;
    const { images } = req.body;

    const job = await Job.findById(id);
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });

    job.attachments = images || [];
    job.status = 'completion_requested';
    await job.save();

    const io = req.app.get('io');
    if (job.assignedManager) {
      io.to(job.assignedManager.toString()).emit('completionRequested', job);
    }
    io.emit('completionRequested', { jobId: id });

    if (status === 'completed' || status === 'payment_done') {
      await releaseTechniciansOnCompletion(job, io);
    }

    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

async function getBookingDetails(req, res, next) {
  try {
    const { id } = req.params;
    const job = await Job.findById(id)
      .populate('assignedTechnician', 'name email mobileNumber photoUrl rating experience specialty')
      .populate('client', 'name email mobileNumber')
      .lean();

    if (!job) {
      return res.status(404).json({ success: false, message: 'Booking not found' });
    }

    if (req.user.role === 'client') {
      const userDoc = req.authUser || (await User.findById(req.user.id).select('email mobileNumber phone customerId').lean());
      if (!isCustomerBookingOwner(job, req.user.id, userDoc)) {
        return res.status(403).json({ success: false, message: 'Not authorized to view this booking' });
      }
    }
    if (req.user.role === 'technician' && !isTechnicianOnJob(job, req.user.id)) {
      return res.status(403).json({ success: false, message: 'Not authorized to view this booking' });
    }

    const Review = require('../../models/Review');
    const review = await Review.findOne({ $or: [{ jobId: job._id }, { booking: job._id }] }).lean();
    job.review = review || null;
    job.hasReview = Boolean(review);

    if (status === 'completed' || status === 'payment_done') {
      await releaseTechniciansOnCompletion(job, io);
    }

    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

// ─── Complete Job (POST /api/v2/jobs/:id/complete) ───────────────────────────
async function completeJob(req, res, next) {
  try {
    const { id } = req.params;
    const { otp, workSummary } = req.body || {};

    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Job not found' });
    }

    if (req.user?.role === 'technician') {
      if (!isTechnicianOnJob(job, req.user.id)) {
        return res.status(403).json({ success: false, message: 'Not assigned to this job' });
      }
      if (!isLeadTechnician(job, req.user.id)) {
        return res.status(403).json({
          success: false,
          message: 'Only the Lead Technician has authority to complete and close this job.',
        });
      }
    }

    const skipOtp = shouldSkipCustomerPortalOtp(job);
    const ServiceWorksheet = require('../../models/ServiceWorksheet');
    const worksheet = await ServiceWorksheet.findOne({ jobId: id });
    if (!worksheet) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed: Digital Service Worksheet is missing. Please create and submit a worksheet first.',
      });
    }

    if (workSummary && typeof workSummary === 'string' && workSummary.trim()) {
      if (!worksheet.technicianObservations) {
        worksheet.technicianObservations = workSummary.trim();
      }
    }

    if (!worksheet.beforePhotos || worksheet.beforePhotos.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed: Minimum 1 Before-Work photo must be uploaded.',
      });
    }
    if (!worksheet.afterPhotos || worksheet.afterPhotos.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed: Minimum 1 After-Work photo must be uploaded.',
      });
    }

    if (!skipOtp && !worksheet.completionOtpVerified) {
      if (otp) {
        const bcrypt = require('bcryptjs');
        const OtpVerification = require('../../models/OtpVerification');
        const record = await OtpVerification.findOne({ email: id, purpose: 'complete_job' }).select('+otpHash');
        if (!record || record.expiresAt < new Date()) {
          return res.status(400).json({ success: false, message: 'Customer Portal OTP has expired or is invalid' });
        }
        const ok = await bcrypt.compare(String(otp).trim(), record.otpHash);
        if (!ok) {
          record.attempts += 1;
          await record.save();
          return res.status(400).json({ success: false, message: 'Invalid Customer Portal OTP' });
        }
        record.verifiedAt = new Date();
        await record.save();
        worksheet.completionOtpVerified = true;
      } else {
        return res.status(400).json({
          success: false,
          message: 'Validation failed: Customer Portal OTP verification is required.',
        });
      }
    }

    if (worksheet.status !== 'submitted' && worksheet.status !== 'approved') {
      worksheet.status = 'submitted';
      worksheet.submittedAt = new Date();
    }
    await worksheet.save();

    job.status = 'completed';
    job.completedAt = new Date();
    job._statusNote = skipOtp ? 'Job completed directly (Admin Work Order)' : 'Job completed with Customer Portal OTP';
    job._statusChangedBy = req.user?.id || null;
    await job.save();

    const io = req.app.get('io') || global._socketIo;
    await releaseTechniciansOnCompletion(job, io);

    const socketPayload = {
      jobId: job._id.toString(),
      bookingId: job._id.toString(),
      status: 'completed',
      note: job._statusNote,
      updatedBy: req.user?.role || 'technician',
      updatedAt: new Date(),
      job: job.toObject ? job.toObject() : job,
    };

    if (io) {
      io.to('admin_room').emit('jobStatusUpdated', socketPayload);
      io.to('admin_room').emit('bookingStatusUpdated', socketPayload);
      if (job.client) {
        io.to(job.client.toString()).emit('jobStatusUpdated', socketPayload);
        io.to(job.client.toString()).emit('jobCompleted', job);
      }
      emitToJobTechnicians(io, job, 'jobStatusUpdated', socketPayload);
      io.emit('jobStatusUpdated', socketPayload);
      io.emit('bookingStatusUpdated', socketPayload);
    }

    if (job.client) {
      await notificationService.createNotification(
        job.client,
        'Service Completed',
        `Your service request for ${job.serviceName || job.title} has been completed.`,
        'job_completed',
        io,
        { jobId: job._id.toString() }
      );
    }

    return res.json({
      success: true,
      message: 'Job completed and proof submitted successfully.',
      data: job,
      worksheet,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createBooking,
  assignById,
  assignBooking,
  acceptJob,
  updateJobStatus,
  completeJob,
  requestPayment,
  listBookings,
  uploadWork,
  getBookingDetails,
};
