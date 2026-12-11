const express = require('express');
const quoteControllerV2 = require('../../controllers/v2/quoteControllerV2');
const { optionalAuthenticate } = require('../../middlewares/auth');
const rateLimit = require('../../middlewares/rateLimit');

const router = express.Router();

router.post(
  '/',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 20, keyPrefix: 'consultations' }),
  optionalAuthenticate,
  quoteControllerV2.submitConsultationRequest
);

module.exports = router;
