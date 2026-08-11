const express = require('express');
const { isHost, requireBookerToken } = require('../lib/auth');
const {
  listBookings,
  createBooking,
  counterBooking,
  acceptBooking,
  rejectBooking
} = require('../services/bookingService');

const router = express.Router();

// GET /api/bookings — the calendar feed. Host sees everything; bookers see their own
// hidden bookings but not anyone else's.
router.get('/', async (req, res) => {
  try {
    const asHost = isHost(req);
    const bookerToken = req.header('x-booker-token') || null;
    const bookings = await listBookings({ asHost, bookerToken });
    res.json(bookings);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/bookings — submit a new request. Places the escrow hold immediately.
router.post('/', requireBookerToken, async (req, res) => {
  try {
    const { day, startSlot, endSlot, pitch, hideIdentity } = req.body;
    if (!day) return res.status(400).json({ error: 'day is required (YYYY-MM-DD)' });
    const booking = await createBooking({
      bookerToken: req.bookerToken,
      day, startSlot, endSlot, pitch, hideIdentity
    });
    res.status(201).json(booking);
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

function resolveParty(req) {
  // Host acts with the passcode header; a booker acts with their token header.
  // The route handlers below check that the acting party actually owns the booking.
  if (isHost(req)) return 'host';
  if (req.header('x-booker-token')) return 'booker';
  return null;
}

router.post('/:id/counter', async (req, res) => {
  try {
    const by = resolveParty(req);
    if (!by) return res.status(401).json({ error: 'Provide x-host-passcode or x-booker-token' });
    const { startSlot, endSlot } = req.body;
    const booking = await counterBooking(req.params.id, { by, startSlot, endSlot });
    res.json(booking);
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/:id/accept', async (req, res) => {
  try {
    const by = resolveParty(req);
    if (!by) return res.status(401).json({ error: 'Provide x-host-passcode or x-booker-token' });
    const booking = await acceptBooking(req.params.id, { by });
    res.json(booking);
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const by = resolveParty(req);
    if (!by) return res.status(401).json({ error: 'Provide x-host-passcode or x-booker-token' });
    const booking = await rejectBooking(req.params.id, { by });
    res.json(booking);
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
