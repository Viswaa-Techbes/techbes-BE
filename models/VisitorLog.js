const mongoose = require('mongoose');

const visitorLogSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      trim: true,
      maxlength: 120,
      index: true,
      default: '',
    },
    visitorId: {
      type: String,
      trim: true,
      maxlength: 120,
      index: true,
      default: '',
    },
    path: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
      index: true,
    },
    referrer: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    userAgent: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    deviceType: {
      type: String,
      enum: ['Mobile', 'Desktop', 'Tablet', 'Unknown'],
      default: 'Desktop',
      index: true,
    },
    browser: {
      type: String,
      trim: true,
      maxlength: 60,
      default: 'Unknown',
    },
    os: {
      type: String,
      trim: true,
      maxlength: 60,
      default: 'Unknown',
    },
    ipHash: {
      type: String,
      trim: true,
      maxlength: 64,
      index: true,
      default: '',
    },
    city: {
      type: String,
      trim: true,
      maxlength: 120,
      default: 'Unknown',
      index: true,
    },
    region: {
      type: String,
      trim: true,
      maxlength: 120,
      default: 'Unknown',
    },
    country: {
      type: String,
      trim: true,
      maxlength: 80,
      default: 'Unknown',
    },
    latitude: {
      type: Number,
      default: null,
    },
    longitude: {
      type: Number,
      default: null,
    },
    screenWidth: {
      type: Number,
      default: null,
    },
    domain: {
      type: String,
      trim: true,
      maxlength: 120,
      default: 'techbes.co.in',
      index: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  }
);

// Compound indexes for fast dashboard queries & TTL retention (180 days)
visitorLogSchema.index({ createdAt: -1, visitorId: 1 });
visitorLogSchema.index({ createdAt: -1, city: 1 });
visitorLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

module.exports = mongoose.model('VisitorLog', visitorLogSchema);
