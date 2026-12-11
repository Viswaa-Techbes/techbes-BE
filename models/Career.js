const mongoose = require('mongoose');

const careerSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      trim: true,
      default: '',
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    role: {
      type: String,
      trim: true,
      default: '',
    },
    roleApplied: {
      type: String,
      required: true,
      trim: true,
    },
    experience: {
      type: String,
      required: true,
    },
    city: {
      type: String,
      trim: true,
      default: 'Bangalore',
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
    resumeUrl: {
      type: String,
      required: true,
    },
    resumeOriginalName: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['new', 'shortlisted', 'interview', 'hired', 'rejected', 'applied'],
      default: 'new',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Career', careerSchema);
