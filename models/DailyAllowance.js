const mongoose = require('mongoose');

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function getFullWeekdayName(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS[dt.getUTCDay()] || '';
}

const dailyAllowanceSchema = new mongoose.Schema(
  {
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    date: {
      type: String, // YYYY-MM-DD
      required: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'],
    },
    day: {
      type: String,
      default: '',
      trim: true,
    },
    fromLocation: {
      type: String,
      default: '',
      trim: true,
    },
    workSiteTo: {
      type: String,
      default: '',
      trim: true,
    },
    lunchClaimed: {
      type: Number,
      default: 0,
      min: 0,
    },
    lunchApproved: {
      type: Number,
      default: 0,
      min: 0,
    },
    lunchCapApplied: {
      type: Number,
      default: 100,
      min: 0,
    },
    travel: {
      type: Number,
      default: 0,
      min: 0,
    },
    toll: {
      type: Number,
      default: 0,
      min: 0,
    },
    other: {
      type: Number,
      default: 0,
      min: 0,
    },
    kilometers: {
      type: Number,
      default: 0,
      min: 0,
    },
    expenseDetails: {
      type: String,
      default: '',
      trim: true,
    },
    totalClaimed: {
      type: Number,
      default: 0,
      min: 0,
    },
    managerStatus: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected'],
      default: 'Pending',
    },
    remarks: {
      type: String,
      default: '',
      trim: true,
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
    receiptUrl: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true }
);

dailyAllowanceSchema.index({ employeeId: 1, date: 1 }, { unique: true });
dailyAllowanceSchema.index({ date: 1 });

dailyAllowanceSchema.pre('validate', function computeDerivedFields(next) {
  if (this.date && (!this.day || this.isModified('date'))) {
    this.day = getFullWeekdayName(this.date);
  }
  const lunchC = Math.max(0, Number(this.lunchClaimed) || 0);
  const travel = Math.max(0, Number(this.travel) || 0);
  const toll = Math.max(0, Number(this.toll) || 0);
  const other = Math.max(0, Number(this.other) || 0);
  this.lunchClaimed = lunchC;
  this.travel = travel;
  this.toll = toll;
  this.other = other;
  this.totalClaimed = Math.round((lunchC + travel + toll + other) * 100) / 100;
  next();
});

module.exports = mongoose.model('DailyAllowance', dailyAllowanceSchema);
module.exports.getFullWeekdayName = getFullWeekdayName;
