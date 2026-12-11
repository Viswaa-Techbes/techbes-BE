const mongoose = require('mongoose');

const tripLocationSchema = new mongoose.Schema(
  {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    address: { type: String, default: '' },
  },
  { _id: false }
);

const tripLogSchema = new mongoose.Schema(
  {
    technicianId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Job',
      default: null,
      index: true,
    },
    fromLocation: {
      type: String,
      default: '',
      trim: true,
    },
    toLocation: {
      type: String,
      default: '',
      trim: true,
    },
    startKm: {
      type: Number,
      required: true,
      min: 0,
    },
    startMeterPhotoUrl: {
      type: String,
      required: true,
      trim: true,
    },
    startLocation: {
      type: tripLocationSchema,
      default: () => ({}),
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    endKm: {
      type: Number,
      default: null,
      min: 0,
    },
    endMeterPhotoUrl: {
      type: String,
      default: '',
      trim: true,
    },
    endLocation: {
      type: tripLocationSchema,
      default: () => ({}),
    },
    endedAt: {
      type: Date,
      default: null,
    },
    totalKm: {
      type: Number,
      default: 0,
      min: 0,
    },
    ratePerKm: {
      type: Number,
      default: 5,
      min: 0,
    },
    allowanceAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    expenseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Expense',
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'completed', 'cancelled'],
      default: 'active',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TripLog', tripLogSchema);
