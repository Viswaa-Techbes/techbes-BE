const express = require('express');
const router = express.Router();
const aiService = require('../../services/aiService');
const { processServiceRecommendation } = require('../../services/aiRecommendationService');
const { generateAiQuotation } = require('../../services/aiQuotationService');
const { authenticate } = require('../../middlewares/auth');
const rateLimit = require('../../middlewares/rateLimit');

const aiQuotationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  keyPrefix: 'ai-quotation',
  message: 'Too many AI quotation requests. Please wait a moment and try again.',
});

router.post('/chat', aiService.processChat);
router.post('/recommend-services', processServiceRecommendation);
router.post('/quotation', aiQuotationLimiter, async (req, res) => {
  try {
    const result = await generateAiQuotation(req.body || {});
    return res.status(200).json({ success: true, data: result });
  } catch (err) {
    console.error('[AI Quotation Error]:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate AI quotation. Please try again.',
    });
  }
});
router.post('/handoff', authenticate, aiService.createAiTicketHandoff);

module.exports = router;
