const mongoose = require('mongoose');

const docSchema = new mongoose.Schema(
  {
    url: { type: String, default: '' },
    publicId: { type: String, default: '' },
    type: { type: String, default: '' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const kycApplicationSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
    },
    mobileNumber: {
      type: String,
      required: [true, 'Mobile number is required'],
      trim: true,
      index: true,
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      default: '',
    },
    role: {
      type: String,
      enum: ['technician', 'manager'],
      default: 'technician',
    },
    specialty: {
      type: String,
      trim: true,
      default: '',
    },
    skills: {
      type: [String],
      default: [],
    },
    address: {
      type: String,
      trim: true,
      default: '',
    },
    pincode: {
      type: String,
      trim: true,
      default: '',
    },
    aadhaarNumber: {
      type: String,
      trim: true,
      default: '',
    },
    panNumber: {
      type: String,
      trim: true,
      default: '',
    },
    kycDocuments: {
      aadhaarFront: { type: docSchema, default: () => ({}) },
      aadhaarBack: { type: docSchema, default: () => ({}) },
      panCard: { type: docSchema, default: () => ({}) },
      signature: { type: docSchema, default: () => ({}) },
      bankProof: { type: docSchema, default: () => ({}) },
      selfie: { type: docSchema, default: () => ({}) },
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'reupload_requested'],
      default: 'pending',
    },
    rejectionReason: {
      type: String,
      default: '',
    },
    linkedUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('KycApplication', kycApplicationSchema);
