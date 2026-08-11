require('dotenv').config();
const express = require('express');
const cors = require('cors');

const bookersRoute = require('./routes/bookers');
const bookingsRoute = require('./routes/bookings');
const cronRoute = require('./routes/cron');
const webhookRoute = require('./routes/webhook');

const app = express();

app.use(cors({ origin: process.env.ALLOWED_ORIGIN || '*' }));

// Stripe webhook needs the raw body for signature verification, so it's mounted
// BEFORE the json body-parser, and only that one route uses express.raw().
app.use('/webhooks/stripe', express.raw({ type: 'application/json' }), webhookRoute);

app.use(express.json());

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api/bookers', bookersRoute);
app.use('/api/bookings', bookingsRoute);
app.use('/api/cron', cronRoute);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal error' });
});

module.exports = app;
