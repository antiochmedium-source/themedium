const pool = require('../db');
const stripe = require('../stripe');
const { price, slotToDate, isValidSlotRange } = require('../lib/time');

async function getOrCreateBooker(token, name) {
  const existing = await pool.query('select * from bookers where token = $1', [token]);
  if (existing.rows[0]) {
    if (name && name !== existing.rows[0].name) {
      await pool.query('update bookers set name = $1 where token = $2', [name, token]);
    }
    return { ...existing.rows[0], name: name || existing.rows[0].name };
  }
  const inserted = await pool.query(
    'insert into bookers (token, name) values ($1, $2) returning *',
    [token, name || null]
  );
  return inserted.rows[0];
}

// Called after the frontend collects a card via Stripe Elements and creates a SetupIntent.
// We start a Stripe Customer for this booker if they don't have one yet.
async function ensureStripeCustomer(bookerToken) {
  const { rows } = await pool.query('select * from bookers where token = $1', [bookerToken]);
  const booker = rows[0];
  if (!booker) throw Object.assign(new Error('Unknown booker'), { status: 404 });
  if (booker.stripe_customer_id) return booker;

  const customer = await stripe.customers.create({ metadata: { bookerToken } });
  await pool.query('update bookers set stripe_customer_id = $1 where token = $2', [customer.id, bookerToken]);
  return { ...booker, stripe_customer_id: customer.id };
}

async function saveBookerPaymentMethod(bookerToken, paymentMethodId) {
  await pool.query('update bookers set stripe_payment_method_id = $1 where token = $2', [paymentMethodId, bookerToken]);
}

async function fetchBookingFull(client, id) {
  const b = await client.query('select * from bookings where id = $1', [id]);
  if (!b.rows[0]) return null;
  const thread = await client.query(
    'select * from negotiation_entries where booking_id = $1 order by created_at asc',
    [id]
  );
  const tx = await client.query(
    'select * from transactions where booking_id = $1 order by created_at asc',
    [id]
  );
  return { ...b.rows[0], thread: thread.rows, transactions: tx.rows };
}

function currentEntry(booking) {
  return booking.thread[booking.thread.length - 1];
}

function isTerminal(booking) {
  return ['accepted', 'rejected', 'cancelled'].includes(booking.status);
}

// Attaches `conflict: true` to any non-terminal booking whose current range
// overlaps another non-terminal booking on the same day.
function annotateConflicts(bookings) {
  const byDay = {};
  bookings.forEach(b => {
    if (isTerminal(b)) return;
    (byDay[b.day] = byDay[b.day] || []).push(b);
  });
  const conflictIds = new Set();
  Object.values(byDay).forEach(list => {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = currentEntry(list[i]), c = currentEntry(list[j]);
        if (a.start_slot < c.end_slot && c.start_slot < a.end_slot) {
          conflictIds.add(list[i].id);
          conflictIds.add(list[j].id);
        }
      }
    }
  });
  return bookings.map(b => ({ ...b, conflict: conflictIds.has(b.id) }));
}

async function listBookings({ asHost, bookerToken }) {
  const { rows } = await pool.query(
    `select bk.*, k.name as booker_name
     from bookings bk join bookers k on k.token = bk.booker_token
     order by bk.day asc, bk.created_at asc`
  );
  const full = [];
  for (const row of rows) {
    const thread = await pool.query(
      'select * from negotiation_entries where booking_id = $1 order by created_at asc',
      [row.id]
    );
    const tx = await pool.query(
      'select * from transactions where booking_id = $1 order by created_at asc',
      [row.id]
    );
    full.push({ ...row, thread: thread.rows, transactions: tx.rows });
  }
  const annotated = annotateConflicts(full);
  return annotated.map(b => {
    const mine = bookerToken && b.booker_token === bookerToken;
    if (b.hide_identity && !asHost && !mine) {
      return { ...b, pitch: null, booker_name: null, booker_name_redacted: true };
    }
    return b;
  });
}

async function createBooking({ bookerToken, day, startSlot, endSlot, pitch, hideIdentity }) {
  if (!isValidSlotRange(startSlot, endSlot)) {
    throw Object.assign(new Error('Invalid time range'), { status: 400 });
  }
  const booker = await pool.query('select * from bookers where token = $1', [bookerToken]);
  if (!booker.rows[0] || !booker.rows[0].stripe_customer_id || !booker.rows[0].stripe_payment_method_id) {
    throw Object.assign(new Error('Booker has no saved payment method yet — call /api/bookers/setup-intent first'), { status: 400 });
  }
  const amount = price(startSlot, endSlot);

  const intent = await stripe.paymentIntents.create({
    amount: Math.round(amount * 100),
    currency: 'usd',
    customer: booker.rows[0].stripe_customer_id,
    payment_method: booker.rows[0].stripe_payment_method_id,
    capture_method: 'manual',
    confirm: true,
    off_session: true
  });

  const client = await pool.connect();
  try {
    await client.query('begin');
    const ins = await client.query(
      `insert into bookings (day, booker_token, pitch, hide_identity, status, payment_intent_id)
       values ($1,$2,$3,$4,'pending',$5) returning *`,
      [day, bookerToken, pitch || null, !!hideIdentity, intent.id]
    );
    const booking = ins.rows[0];
    await client.query(
      `insert into negotiation_entries (booking_id, by_party, start_slot, end_slot, price)
       values ($1,'booker',$2,$3,$4)`,
      [booking.id, startSlot, endSlot, amount]
    );
    await client.query(
      `insert into transactions (booking_id, kind, amount, note) values ($1,'hold',$2,$3)`,
      [booking.id, amount, `Held ${amount.toFixed(2)} in escrow`]
    );
    await client.query('commit');
    return fetchBookingFull(client, booking.id);
  } catch (err) {
    await client.query('rollback');
    // Best-effort: release the hold we just placed since the booking row failed to save.
    try { await stripe.paymentIntents.cancel(intent.id); } catch (_) {}
    throw err;
  } finally {
    client.release();
  }
}

// by: 'host' | 'booker'. Turn-taking: you can only act on a booking when the
// LAST proposal was made by the other party (you can't accept/counter your own move).
function assertTurn(booking, by) {
  const last = currentEntry(booking);
  if (last.by_party === by) {
    throw Object.assign(new Error(`It's not your turn — waiting on the ${by === 'host' ? 'booker' : 'host'}`), { status: 409 });
  }
}

async function counterBooking(id, { by, startSlot, endSlot }) {
  if (!isValidSlotRange(startSlot, endSlot)) {
    throw Object.assign(new Error('Invalid time range'), { status: 400 });
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    const booking = await fetchBookingFull(client, id);
    if (!booking) throw Object.assign(new Error('Not found'), { status: 404 });
    if (isTerminal(booking)) throw Object.assign(new Error('Booking already finalized'), { status: 409 });
    assertTurn(booking, by);

    const last = currentEntry(booking);
    const newPrice = price(startSlot, endSlot);

    if (newPrice !== Number(last.price)) {
      // Release the old hold, place a fresh one for the new amount, on the same saved card.
      await stripe.paymentIntents.cancel(booking.payment_intent_id).catch(() => {});
      const bookerRow = await client.query('select * from bookers where token = $1', [booking.booker_token]);
      const bk = bookerRow.rows[0];
      const newIntent = await stripe.paymentIntents.create({
        amount: Math.round(newPrice * 100),
        currency: 'usd',
        customer: bk.stripe_customer_id,
        payment_method: bk.stripe_payment_method_id,
        capture_method: 'manual',
        confirm: true,
        off_session: true
      });
      await client.query('update bookings set payment_intent_id = $1, status = $2, updated_at = now() where id = $3',
        [newIntent.id, 'negotiating', id]);
      await client.query(
        `insert into transactions (booking_id, kind, amount, note) values ($1,'release',$2,$3)`,
        [id, last.price, `Released ${Number(last.price).toFixed(2)} — counter-offer changed the price`]
      );
      await client.query(
        `insert into transactions (booking_id, kind, amount, note) values ($1,'hold',$2,$3)`,
        [id, newPrice, `Held ${newPrice.toFixed(2)} for the new proposed time`]
      );
    } else {
      await client.query('update bookings set status = $1, updated_at = now() where id = $2', ['negotiating', id]);
    }

    await client.query(
      `insert into negotiation_entries (booking_id, by_party, start_slot, end_slot, price)
       values ($1,$2,$3,$4,$5)`,
      [id, by, startSlot, endSlot, newPrice]
    );
    await client.query('commit');
    return fetchBookingFull(client, id);
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

async function acceptBooking(id, { by }) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const booking = await fetchBookingFull(client, id);
    if (!booking) throw Object.assign(new Error('Not found'), { status: 404 });
    if (isTerminal(booking)) throw Object.assign(new Error('Booking already finalized'), { status: 409 });
    assertTurn(booking, by);

    const last = currentEntry(booking);
    await client.query('update bookings set status = $1, updated_at = now() where id = $2', ['accepted', id]);
    await client.query(
      `insert into transactions (booking_id, kind, amount, note) values ($1,'hold',$2,$3)`,
      [id, last.price, `Locked in — held until session starts, releases automatically`]
    );
    await client.query('commit');
    return fetchBookingFull(client, id);
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

async function rejectBooking(id, { by }) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const booking = await fetchBookingFull(client, id);
    if (!booking) throw Object.assign(new Error('Not found'), { status: 404 });
    if (isTerminal(booking)) throw Object.assign(new Error('Booking already finalized'), { status: 409 });

    const last = currentEntry(booking);
    const newStatus = by === 'host' ? 'rejected' : 'cancelled';
    await stripe.paymentIntents.cancel(booking.payment_intent_id).catch(() => {});
    await client.query('update bookings set status = $1, updated_at = now() where id = $2', [newStatus, id]);
    await client.query(
      `insert into transactions (booking_id, kind, amount, note) values ($1,'refund',$2,$3)`,
      [id, last.price, `Refunded ${Number(last.price).toFixed(2)} in full — ${newStatus}`]
    );
    await client.query('commit');
    return fetchBookingFull(client, id);
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

// The core of the "pay at the exact start time" promise. Safe to call as often as you like —
// it only touches bookings that are accepted, not yet captured, and whose start time has passed.
async function captureDueBookings() {
  const { rows } = await pool.query(
    `select * from bookings where status = 'accepted' and captured = false`
  );
  const captured = [];
  for (const booking of rows) {
    const thread = await pool.query(
      'select * from negotiation_entries where booking_id = $1 order by created_at desc limit 1',
      [booking.id]
    );
    const last = thread.rows[0];
    const startsAt = slotToDate(booking.day, last.start_slot);
    if (new Date() < startsAt) continue;

    try {
      await stripe.paymentIntents.capture(booking.payment_intent_id);
      await pool.query('update bookings set captured = true, captured_at = now() where id = $1', [booking.id]);
      await pool.query(
        `insert into transactions (booking_id, kind, amount, note) values ($1,'capture',$2,$3)`,
        [booking.id, last.price, `Released ${Number(last.price).toFixed(2)} to the host — session started`]
      );
      captured.push(booking.id);
    } catch (err) {
      console.error(`Failed to capture booking ${booking.id}:`, err.message);
    }
  }
  return captured;
}

module.exports = {
  getOrCreateBooker,
  ensureStripeCustomer,
  saveBookerPaymentMethod,
  listBookings,
  fetchBookingFull: id => pool.connect().then(async c => { const r = await fetchBookingFull(c, id); c.release(); return r; }),
  createBooking,
  counterBooking,
  acceptBooking,
  rejectBooking,
  captureDueBookings
};
