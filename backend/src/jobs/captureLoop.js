const { captureDueBookings } = require('../services/bookingService');

function startCaptureLoop(intervalMs = 30000) {
  setInterval(async () => {
    try {
      const captured = await captureDueBookings();
      if (captured.length) console.log(`Captured ${captured.length} booking(s):`, captured);
    } catch (err) {
      console.error('Capture loop error:', err);
    }
  }, intervalMs);
  console.log(`Capture loop running every ${intervalMs / 1000}s.`);
}

module.exports = { startCaptureLoop };
