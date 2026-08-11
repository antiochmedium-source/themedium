const express = require('express');
const stripe = require('../stripe');

const router = express.Router();

// Mounted with express.raw() in app.js — Stripe's signature check needs the raw body.
router.post('/', async (req, res) => {
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature check failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  switch (event.type) {
    case 'payment_intent.payment_failed':
      console.warn('Payment failed for intent', event.data.object.id, event.data.object.last_payment_error?.message);
      // In a fuller build: look up the booking by payment_intent_id and flag it so the
      // host sees "card failed" instead of a silent pending request.
      break;
    case 'payment_intent.canceled':
    case 'payment_intent.succeeded':
      // Informational — our own routes already update the DB when we initiate these
      // actions. This is here so you have a place to reconcile if Stripe and your DB
      // ever disagree (e.g. a hold expired on Stripe's side before you acted on it).
      break;
    default:
      break;
  }

  res.json({ received: true });
});

module.exports = router;
