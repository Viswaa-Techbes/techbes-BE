const User = require('../models/User');
const Job = require('../models/Job');

const ACTIVE_JOB_STATUSES = [
  'assigned',
  'accepted',
  'travelling',
  'arrived',
  'working',
  'started',
  'in_progress',
  'work_uploaded',
  'completion_requested',
];

function shouldSkipCustomerPortalOtp(job) {
  if (!job) return false;
  const hasCustomerAccount = Boolean(job.customerId || job.client);
  return (
    job.requiresCustomerPortalOtp === false ||
    job.bookingSource === 'admin' ||
    job.isAdminCreated === true ||
    (!hasCustomerAccount && job.bookingSource !== 'customer_portal')
  );
}

function extractId(val) {
  if (!val) return '';
  if (typeof val === 'object' && val._id) return String(val._id);
  return String(val);
}

function getAssignedTechnicianIds(job) {
  if (!job) return [];
  const ids = new Set();
  if (Array.isArray(job.assignedTechnicians)) {
    for (const member of job.assignedTechnicians) {
      const id = extractId(member?.technicianId || member?._id);
      if (id) ids.add(id);
    }
  }
  const leadId = extractId(job.leadTechnicianId);
  if (leadId) ids.add(leadId);
  const primaryId = extractId(job.assignedTechnician);
  if (primaryId) ids.add(primaryId);
  const legacyId = extractId(job.technicianId);
  if (legacyId) ids.add(legacyId);
  return Array.from(ids);
}

function isTechnicianOnJob(job, userId) {
  if (!job || !userId) return false;
  const uid = String(userId);
  return getAssignedTechnicianIds(job).includes(uid);
}

function isLeadTechnician(job, userId) {
  if (!job || !userId) return false;
  const uid = String(userId);

  if (job.leadTechnicianId) {
    return extractId(job.leadTechnicianId) === uid;
  }

  if (Array.isArray(job.assignedTechnicians) && job.assignedTechnicians.length > 0) {
    const leadEntry = job.assignedTechnicians.find((m) => m.role === 'lead');
    if (leadEntry) {
      return extractId(leadEntry.technicianId) === uid;
    }
  }

  if (job.assignedTechnician) {
    return extractId(job.assignedTechnician) === uid;
  }

  return false;
}

async function releaseTechniciansOnCompletion(job, io = null, { incrementCompleted = true } = {}) {
  const techIds = getAssignedTechnicianIds(job);
  if (techIds.length === 0) return;

  await Promise.allSettled(
    techIds.map(async (techId) => {
      const otherActiveJob = await Job.findOne({
        _id: { $ne: job._id },
        status: { $in: ACTIVE_JOB_STATUSES },
        $or: [
          { assignedTechnician: techId },
          { leadTechnicianId: techId },
          { 'assignedTechnicians.technicianId': techId },
        ],
      })
        .select('_id')
        .lean();

      const updateOps = {
        $set: {
          availabilityStatus: otherActiveJob ? 'BUSY' : 'ONLINE',
          isOnline: true,
          activeJobId: otherActiveJob ? otherActiveJob._id : null,
        },
      };
      if (incrementCompleted) {
        updateOps.$inc = { completedJobs: 1 };
      }

      const techUser = await User.findByIdAndUpdate(techId, updateOps, { new: true })
        .select('name availabilityStatus isOnline')
        .lean();

      if (io && techUser) {
        io.to('admin_room').emit('technicianStatusUpdate', {
          technicianId: techId,
          name: techUser.name,
          availabilityStatus: techUser.availabilityStatus,
          isOnline: true,
          timestamp: new Date().toISOString(),
        });
      }
    })
  );
}

function emitToJobTechnicians(io, job, eventName, payload) {
  if (!io || !job) return;
  const techIds = getAssignedTechnicianIds(job);
  for (const techId of techIds) {
    io.to(techId).emit(eventName, payload);
  }
}

module.exports = {
  ACTIVE_JOB_STATUSES,
  shouldSkipCustomerPortalOtp,
  getAssignedTechnicianIds,
  isTechnicianOnJob,
  isLeadTechnician,
  releaseTechniciansOnCompletion,
  emitToJobTechnicians,
};
