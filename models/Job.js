const mongoose = require('mongoose');
require('./JobStatusHistory');

const JOB_STATUSES = [
  'pending',
  'otp_verified',
  'not_visited',
  'site_visited',
  'assigned',
  'accepted',
  'travelling',
  'arrived',
  'working',
  'in_progress',
  'started',
  'work_uploaded',
  'completion_requested',
  'approved_by_manager',
  'payment_requested',
  'payment_pending',
  'payment_done',
  'completed',
  'closed',
  'cancellation_requested',
  'cancelled'
];
const PAYMENT_STATUSES = ['pending', 'advance_paid', 'requested', 'pending_payment', 'verification_pending', 'paid', 'rejected', 'FREE', 'NOT_REQUIRED'];

const jobSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Job title is required'],
      trim: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: JOB_STATUSES,
      default: 'assigned',
    },
    assignedTechnician: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    leadTechnicianId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    assignedTechnicians: [
      {
        technicianId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
          required: true,
        },
        name: { type: String, default: '', trim: true },
        employeeCode: { type: String, default: '', trim: true },
        role: { type: String, enum: ['lead', 'member'], default: 'member' },
        _id: false,
      },
    ],
    assignedManager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false,
      default: null,
    },
    location: {
      type: String, // Acts as address
      default: '',
    },
    googleMapsLink: {
      type: String,
      default: '',
    },
    attachments: [
      {
        type: String,
      },
    ],
    // Compatibility fields
    customerName: {
      type: String,
      default: '',
    },
    serviceType: {
      type: String,
      enum: ['installation', 'repair', 'other'],
      default: 'other',
    },
    customerPhone: {
      type: String,
      default: '',
    },
    customerEmail: {
      type: String,
      default: '',
      trim: true,
    },
    scheduledTime: {
      type: String,
      default: 'ASAP',
    },
    price: {
      type: Number,
      default: 0,
    },
    amount: {
      type: Number,
      default: 0,
      min: 0,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'pending',
    },
    quoteRequestId: {
      type: String,
      default: null,
    },
    paymentDescription: {
      type: String,
      default: '',
      trim: true,
    },
    currency: {
      type: String,
      default: 'INR',
      trim: true,
    },
    orderId: {
      type: String,
      default: '',
      trim: true,
    },
    paymentId: {
      type: String,
      default: '',
      trim: true,
    },
    paymentSignature: {
      type: String,
      default: '',
      trim: true,
    },
    useNewFlow: {
      type: Boolean,
      default: false,
    },
    isAdminCreated: {
      type: Boolean,
      default: false,
    },
    bookingSource: {
      type: String,
      enum: ['customer_portal', 'admin'],
      default: 'customer_portal',
    },
    requiresCustomerPortalOtp: {
      type: Boolean,
      default: true,
    },
    v2Metadata: {
      type: Map,
      of: String,
      default: {},
    },
    // ─── Dynamic Catalog Reference Fields ─────────────────────────────────────
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      default: null,
    },
    subcategoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SubCategory',
      default: null,
    },
    packageId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    products: [
      {
        product: { type: String, trim: true },
        variant: { type: String, trim: true },
        quantity: { type: Number, min: 1 },
        unitPrice: { type: Number, min: 0 },
        total: { type: Number, min: 0 },
        _id: false
      }
    ],
    bookingAnswers: [
      {
        question: { type: String, default: '' },
        answer: { type: mongoose.Schema.Types.Mixed, default: '' },
        _id: false,
      }
    ],
    uploadedImages: { type: [String], default: [] },
    geoLocation: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
    },
    addressDetails: {
      pincode: { type: String, default: '' },
      area: { type: String, default: '' },
      city: { type: String, default: '' },
      district: { type: String, default: '' },
      state: { type: String, default: '' },
      addressType: { type: String, default: 'home' },
      houseNumber: { type: String, default: '' },
      street: { type: String, default: '' },
      landmark: { type: String, default: '' },
      country: { type: String, default: '' },
      manualNotes: { type: String, default: '' },
      formattedAddress: { type: String, default: '' },
    },
    cctvDetails: {
      propertyType: { type: String, default: '' },
      cameraTypes: [
        {
          type: { type: String, default: '' },
          quantity: { type: Number, default: 0 },
          _id: false
        }
      ],
      installationType: { type: String, default: '' },
      installationRequired: { type: Boolean, default: false },
      cableType: { type: String, default: '' },
      wiringRequired: { type: Boolean, default: false },
      cableLength: { type: Number, default: 0 },
      existingCable: { type: Boolean, default: false },
      dvrRequired: { type: Boolean, default: false },
      nvrRequired: { type: Boolean, default: false },
      dvrChannels: { type: Number, default: 0 },
      selectedDvrChannels: { type: String, default: '' },
      recommendedDvrChannels: { type: String, default: '' },
      networkRack: { type: Boolean, default: false },
      monitorMounting: { type: Boolean, default: false },
      hddCapacity: { type: String, default: '' },
      rackType: { type: String, default: '' },
      category: {
        id: { type: mongoose.Schema.Types.ObjectId, ref: 'CctvCategory', default: null },
        name: { type: String, default: '', trim: true },
        slug: { type: String, default: '', trim: true },
      },
      subcategory: {
        id: { type: mongoose.Schema.Types.ObjectId, ref: 'CctvSubcategory', default: null },
        name: { type: String, default: '', trim: true },
        slug: { type: String, default: '', trim: true },
      },
      cameraType: {
        id: { type: mongoose.Schema.Types.ObjectId, ref: 'CctvCameraType', default: null },
        name: { type: String, default: '', trim: true },
        slug: { type: String, default: '', trim: true },
        unitPrice: { type: Number, default: 0, min: 0 },
      },
      cameraCount: { type: Number, default: 0, min: 0 },
      installationArea: { type: String, enum: ['indoor', 'outdoor', ''], default: '' },
      wireLength: { type: Number, default: 0, min: 0 },
      addons: [
        {
          id: { type: mongoose.Schema.Types.ObjectId, ref: 'CctvAddon', default: null },
          name: { type: String, default: '', trim: true },
          slug: { type: String, default: '', trim: true },
          price: { type: Number, default: 0, min: 0 },
          quantity: { type: Number, default: 1, min: 1 },
          total: { type: Number, default: 0, min: 0 },
        },
      ],
      priceBreakdown: {
        baseCharge: { type: Number, default: 0, min: 0 },
        cameraUnitPrice: { type: Number, default: 0, min: 0 },
        cameraCount: { type: Number, default: 0, min: 0 },
        cameraTotal: { type: Number, default: 0, min: 0 },
        indoorCharge: { type: Number, default: 0, min: 0 },
        outdoorCharge: { type: Number, default: 0, min: 0 },
        areaCharge: { type: Number, default: 0, min: 0 },
        wireLength: { type: Number, default: 0, min: 0 },
        wirePricePerMeter: { type: Number, default: 0, min: 0 },
        wireTotal: { type: Number, default: 0, min: 0 },
        addonsTotal: { type: Number, default: 0, min: 0 },
        discountTotal: { type: Number, default: 0, min: 0 },
        couponTotal: { type: Number, default: 0, min: 0 },
        offerAdjustment: { type: Number, default: 0, min: 0 },
        taxableAmount: { type: Number, default: 0, min: 0 },
        taxTotal: { type: Number, default: 0, min: 0 },
        grandTotal: { type: Number, default: 0, min: 0 },
        cameraInstallation: { type: Number, default: 0 },
        cableCharge: { type: Number, default: 0 },
        dvrCharge: { type: Number, default: 0 },
        rackCharge: { type: Number, default: 0 },
        monitorCharge: { type: Number, default: 0 },
        gst: { type: Number, default: 0 },
        discount: { type: Number, default: 0 },
        miscCharges: { type: Number, default: 0 },
        hddTotal: { type: Number, default: 0 },
        rackSelectedTotal: { type: Number, default: 0 },
      },
      products: [
        {
          product: { type: String, trim: true },
          variant: { type: String, trim: true },
          quantity: { type: Number, min: 1 },
          unitPrice: { type: Number, min: 0 },
          total: { type: Number, min: 0 },
          _id: false
        }
      ],
      notes: { type: String, default: '', trim: true },
    },
    additionalChargesStatus: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none',
    },
    additionalCharges: {
      type: Number,
      default: 0,
    },
    appId: {
      type: String,
      default: 'technician-v1',
    },
    client: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    // Booking-flow specific fields
    bookingDate: {
      type: String,
      default: '',
    },
    timeSlot: {
      type: String,
      default: '',
    },
    serviceId: {
      type: String,
      default: '',
    },
    serviceName: {
      type: String,
      default: '',
    },
    acceptedAt: Date,
    startedAt: Date,
    actualStartTime: Date,
    completedAt: Date,
    // Advance payment tracking
    advancePaid: {
      type: Boolean,
      default: false,
    },
    advancePaymentId: {
      type: String,
      default: '',
    },
    advanceAmount: {
      type: Number,
      default: 0,
    },
    remainingAmount: {
      type: Number,
      default: 0,
    },
    transactionId: {
      type: String,
      default: '',
    },
    // Business logic module routing
    module: {
      type: String,
      enum: ['project', 'service_request', 'general'],
      default: 'general',
    },
    // RBAC: which manager/admin created this
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    bookingNumber: {
      type: String,
      unique: true,
      sparse: true,
    },
    // New Booking Collection Schema Fields
    bookingId: {
      type: String,
      default: '',
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    materials: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    addressId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Address',
      default: null,
    },
    bookingStatus: {
      type: String,
      default: 'pending',
    },
    totalAmount: {
      type: Number,
      default: 0,
    },
    technicianId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    scheduledDate: {
      type: String,
      default: '',
    },
    scheduledTime: {
      type: String,
      default: 'ASAP',
    },
    // ─── Dispatch Fields ──────────────────────────────────────────────────────
    assignmentMethod: {
      type: String,
      enum: ['AUTO', 'MANUAL', 'ACCEPTED', 'FALLBACK', null],
      default: null,
    },
    assignmentTime: {
      type: Date,
      default: null,
    },
    dispatchStatus: {
      type: String,
      enum: ['pending_dispatch', 'dispatching', 'assigned', 'no_tech_found', 'pending_admin_assignment', null],
      default: null,
    },
    dispatchNote: {
      type: String,
      default: '',
      trim: true,
    },
    beforePhotos: {
      type: [String],
      default: [],
    },
    afterPhotos: {
      type: [String],
      default: [],
    },
    startOtp: {
      type: String,
      default: '',
    },
    completionOtp: {
      type: String,
      default: '',
    },
    adminVerified: {
      type: Boolean,
      default: false,
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'verified', 'rework_requested'],
      default: 'pending',
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    verificationNote: {
      type: String,
      default: '',
      trim: true,
    },
    dispatchAttempts: {
      type: Number,
      default: 0,
    },
    broadcastedTo: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    }],
    // ─── Cancellation Policy ──────────────────────────────────────────────────
    cancellation: {
      cancelledBy: { type: String, enum: ['customer', 'technician', 'admin', null], default: null },
      reason: { type: String, default: '' },
      validReason: { type: Boolean, default: null },
      approvedByAdmin: { type: Boolean, default: null },
      penaltyAmount: { type: Number, default: 0 },
      cancelledAt: { type: Date, default: null },
      adminNote: { type: String, default: '' },
    },
    // ─── Technician Penalty (when tech cancels after accepting) ───────────────
    technicianPenalty: {
      amount: { type: Number, default: 0 },
      reason: { type: String, default: '' },
      penaltyDate: { type: Date, default: null },
    },
    customerId: {
      type: String,
      default: '',
      index: true,
    },
    latitude: {
      type: Number,
      default: null,
    },
    longitude: {
      type: Number,
      default: null,
    },
  },
  { timestamps: true }
);

jobSchema.pre('validate', async function(next) {
  if (!this.bookingNumber) {
    const timestamp = Math.floor(Date.now() / 1000);
    const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
    this.bookingNumber = `BOOK-${timestamp}-${randomSuffix}`;
  }
  
  // Synchronize Booking Collection schema fields
  this.bookingId = this.bookingNumber;
  if (this.isAdminCreated === true && !this.isModified('bookingSource')) {
    this.bookingSource = 'admin';
    if (!this.isModified('requiresCustomerPortalOtp')) {
      this.requiresCustomerPortalOtp = false;
    }
  }
  if (this.bookingSource === 'admin' && !this.isModified('requiresCustomerPortalOtp')) {
    this.requiresCustomerPortalOtp = false;
  }
  if (this.leadTechnicianId && !this.assignedTechnician) {
    this.assignedTechnician = this.leadTechnicianId;
  }
  if (this.client) this.userId = this.client;
  if (this.assignedTechnician) this.technicianId = this.assignedTechnician;
  if (this.bookingDate) this.scheduledDate = this.bookingDate;
  if (this.timeSlot) this.scheduledTime = this.timeSlot;
  if (this.price || this.amount) this.totalAmount = this.price || this.amount;
  if (this.status) this.bookingStatus = this.status;
  if (this.cctvDetails && !this.materials) {
    this.materials = this.cctvDetails;
  }

  // Look up customerId from User if missing
  if ((this.client || this.userId) && !this.customerId) {
    try {
      const User = mongoose.model('User');
      const u = await User.findById(this.client || this.userId);
      if (u && u.customerId) {
        this.customerId = u.customerId;
      }
    } catch (err) {
      console.error('Error looking up customerId in Job pre-validate:', err);
    }
  }
  
  // Extract latitude and longitude from v2Metadata if not set
  if (this.v2Metadata && (!this.latitude || !this.longitude)) {
    const meta = this.v2Metadata instanceof Map ? Object.fromEntries(this.v2Metadata) : this.v2Metadata;
    if (meta.latitude || meta.lat) {
      this.latitude = Number(meta.latitude || meta.lat) || null;
    }
    if (meta.longitude || meta.lng) {
      this.longitude = Number(meta.longitude || meta.lng) || null;
    }
  }

  if (this.latitude || this.longitude) {
    if (!this.geoLocation) this.geoLocation = { lat: null, lng: null };
    this.geoLocation.lat = this.latitude;
    this.geoLocation.lng = this.longitude;
  }

  next();
});

jobSchema.index({ assignedTechnician: 1, status: 1 });
jobSchema.index({ 'assignedTechnicians.technicianId': 1, status: 1 });
jobSchema.index({ leadTechnicianId: 1, status: 1 });
jobSchema.index({ assignedManager: 1, createdAt: -1 });
jobSchema.index({ 'cctvDetails.category.slug': 1, 'cctvDetails.subcategory.slug': 1 });
jobSchema.index({ 'cctvDetails.cameraType.slug': 1, status: 1, paymentStatus: 1 });

// Automatically audit job status changes
jobSchema.pre('save', function(next) {
  if (this.isNew || this.isModified('status')) {
    this._wasStatusModified = true;
  }
  next();
});

async function triggerStartJobOtp(jobId, clientId, technicianId) {
  try {
    if (!clientId || !technicianId) {
      console.warn(`[OTP Hook] Cannot generate START JOB OTP for Job ${jobId}: client (${clientId}) or technician (${technicianId}) is missing`);
      return;
    }

    const OtpVerification = mongoose.model('OtpVerification');
    const notificationService = require('../services/notificationService');

    // Generate 6 digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    console.log(`[OTP Hook] Automatically generating START JOB OTP for Job ${jobId}: ${otp}`);

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    const bcrypt = require('bcryptjs');
    const otpHash = await bcrypt.hash(otp, 12);

    // Delete existing start_job OTPs for this booking to avoid duplicates
    await OtpVerification.deleteMany({ bookingId: jobId, purpose: 'start_job' });
    await OtpVerification.deleteMany({ email: jobId.toString(), purpose: 'start_job' });

    // Create new OTP record
    await OtpVerification.create({
      email: jobId.toString(), // For compatibility
      otpHash,
      otp, // Plain text OTP
      purpose: 'start_job',
      bookingId: jobId,
      technicianId,
      customerId: clientId,
      used: false,
      expiresAt,
    });

    // Persist startOtp directly on Job document for customer dashboard visibility
    await mongoose.model('Job').findByIdAndUpdate(jobId, { startOtp: otp });

    // Notify Customer
    const io = global._socketIo || null;
    if (io) {
      io.to(clientId.toString()).emit('otpGenerated', {
        jobId: jobId.toString(),
        bookingId: jobId.toString(),
        startOtp: otp,
        type: 'start_job',
      });
      io.to(clientId.toString()).emit('bookingStatusUpdated', {
        jobId: jobId.toString(),
        bookingId: jobId.toString(),
        startOtp: otp,
      });
    }

    const message = `Your technician has arrived. Share this OTP with the technician to start the job. OTP: ${otp}`;
    const title = 'Your technician has arrived';

    await notificationService.createNotification(
      clientId,
      title,
      message,
      'job_assigned', // Type
      io,
      {
        jobId: jobId.toString(),
        otp,
      }
    );

    console.log(`[OTP Hook] Start job OTP generated and notified for Job ${jobId}`);
  } catch (err) {
    console.error('[OTP Hook] Error in triggerStartJobOtp:', err);
  }
}

jobSchema.post('save', async function(doc) {
  if (doc._wasStatusModified) {
    try {
      const JobStatusHistory = mongoose.model('JobStatusHistory');
      await JobStatusHistory.create({
        jobId: doc._id,
        status: doc.status,
        changedBy: doc._statusChangedBy || doc.assignedTechnician || null,
        note: doc._statusNote || (doc.status === 'assigned' && doc.dispatchNote ? `Assigned: ${doc.dispatchNote}` : 'Status updated'),
        lat: doc._statusLat || null,
        lng: doc._statusLng || null,
        timestamp: new Date(),
      });
    } catch (err) {
      console.error('[JobStatusHistory] Error logging pre-save status change:', err);
    }

    if (doc.status === 'assigned') {
      await triggerStartJobOtp(doc._id, doc.client, doc.assignedTechnician);
    }
  }
});

jobSchema.pre('findOneAndUpdate', async function() {
  const update = this.getUpdate();
  let status = null;
  if (update) {
    if (update.status) status = update.status;
    else if (update.$set && update.$set.status) status = update.$set.status;
  }
  if (status) {
    this._newStatusForHistory = status;
    this._noteForHistory = update.note || (update.$set && update.$set.note) || null;
    this._latForHistory = update.lat || (update.$set && update.$set.lat) || null;
    this._lngForHistory = update.lng || (update.$set && update.$set.lng) || null;
  }
});

jobSchema.post('findOneAndUpdate', async function(doc) {
  if (doc && this._newStatusForHistory) {
    try {
      const JobStatusHistory = mongoose.model('JobStatusHistory');
      await JobStatusHistory.create({
        jobId: doc._id,
        status: this._newStatusForHistory,
        changedBy: doc.assignedTechnician || null,
        note: this._noteForHistory || (this._newStatusForHistory === 'assigned' && doc.dispatchNote ? `Assigned: ${doc.dispatchNote}` : 'Status updated'),
        lat: this._latForHistory || null,
        lng: this._lngForHistory || null,
        timestamp: new Date(),
      });
    } catch (err) {
      console.error('[JobStatusHistory] Error logging query status change:', err);
    }

    if (this._newStatusForHistory === 'assigned') {
      await triggerStartJobOtp(doc._id, doc.client, doc.assignedTechnician);
    }
  }
});

module.exports = mongoose.model('Job', jobSchema);
module.exports.JOB_STATUSES = JOB_STATUSES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
