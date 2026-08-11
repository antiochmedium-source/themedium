const express = require('express');
const stripe = require('../stripe');
const { getOrCreateBooker, ensureStripeCustomer, saveBookerPaymentMethod } = require('../services/bookingService');

const router = express.Router();

// Step 1 of booking: get a Stripe SetupIntent so the frontend can collect a card
// with Stripe Elements. The card is saved for reuse on every counter-offer.
router.post('/setup-intent', async (req, res) => {
  try {
    const { bookerToken, name } = req.body;
    if (!bookerToken) return res.status(400).json({ error: 'bookerToken is required' });

    await getOrCreateBooker(bookerToken, name);
    const booker = await ensureStripeCustomer(bookerToken);

    const setupIntent = await stripe.setupIntents.create({
      customer: booker.stripe_customer_id,
      usage: 'off_session'
    });

    res.json({ clientSecret: setupIntent.client_secret, customerId: booker.stripe_customer_id });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Step 2: after Stripe.js confirms the SetupIntent client-side, the frontend sends us
// the resulting payment_method id so future holds can reuse it without re-prompting.
router.post('/save-payment-method', async (req, res) => {
  try {
    const { bookerToken, paymentMethodId } = req.body;
    if (!bookerToken || !paymentMethodId) {
      return res.status(400).json({ error: 'bookerToken and paymentMethodId are required' });
    }
    await saveBookerPaymentMethod(bookerToken, paymentMethodId);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
