-- The Medium — booking/escrow schema
create extension if not exists pgcrypto;

create table if not exists bookers (
  token text primary key,
  name text,
  stripe_customer_id text,
  stripe_payment_method_id text,
  created_at timestamptz not null default now()
);

create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  booker_token text not null references bookers(token),
  pitch text,
  hide_identity boolean not null default false,
  status text not null default 'pending'
    check (status in ('pending','negotiating','accepted','rejected','cancelled')),
  payment_intent_id text,
  captured boolean not null default false,
  captured_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists negotiation_entries (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings(id) on delete cascade,
  by_party text not null check (by_party in ('booker','host')),
  start_slot int not null,
  end_slot int not null,
  price numeric(10,2) not null,
  created_at timestamptz not null default now()
);

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings(id) on delete cascade,
  kind text not null check (kind in ('hold','release','capture','refund')),
  amount numeric(10,2) not null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_bookings_day on bookings(day);
create index if not exists idx_bookings_status on bookings(status);
create index if not exists idx_negotiation_booking on negotiation_entries(booking_id);
create index if not exists idx_transactions_booking on transactions(booking_id);
