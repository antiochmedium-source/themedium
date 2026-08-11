const express = require('express');
const { requireCronSecret } = require('../lib/auth');
const { captureDueBookings } = require('../services/bookingService');

const router = express.Router();

// Hit by an external scheduler (see .github/workflows/capture-cron.yml) as a backup to
// the in-process interval in src/jobs/captureLoop.js — useful if the server sleeps on a
// free hosting tier, since this request also wakes it back up.
router.post('/capture-due', requireCronSecret, async (req, res) => {
  try {
    const captured = await captureDueBookings();
    res.json({ captured });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
