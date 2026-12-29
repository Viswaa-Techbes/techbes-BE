const mongoose = require('mongoose');

const systemSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'global',
    },
    travelRatePerKm: {
      type: Number,
      default: 5,
      min: 0,
    },
    lunchAllowanceCap: {
      type: Number,
      default: 100,
      min: 0,
    },
    aiProvider: {
      type: String,
      enum: ['gemini', 'groq', 'openrouter', 'openai'],
      default: 'gemini',
    },
    aiApiKey: {
      type: String,
      default: '',
      trim: true,
    },
    aiModel: {
      type: String,
      default: '',
      trim: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

systemSettingSchema.statics.getTravelRatePerKm = async function getTravelRatePerKm() {
  const doc = await this.findOne({ key: 'global' }).lean();
  if (doc && typeof doc.travelRatePerKm === 'number' && !Number.isNaN(doc.travelRatePerKm)) {
    return doc.travelRatePerKm;
  }
  return 5;
};

systemSettingSchema.statics.getLunchAllowanceCap = async function getLunchAllowanceCap() {
  const doc = await this.findOne({ key: 'global' }).lean();
  if (doc && typeof doc.lunchAllowanceCap === 'number' && !Number.isNaN(doc.lunchAllowanceCap)) {
    return doc.lunchAllowanceCap;
  }
  return 100;
};

systemSettingSchema.statics.getAiConfig = async function getAiConfig() {
  const doc = await this.findOne({ key: 'global' }).lean();
  return {
    provider: doc?.aiProvider || 'gemini',
    apiKey: doc?.aiApiKey || '',
    model: doc?.aiModel || '',
  };
};

module.exports = mongoose.model('SystemSetting', systemSettingSchema);
