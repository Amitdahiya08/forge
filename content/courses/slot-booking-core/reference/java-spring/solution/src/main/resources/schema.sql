create table if not exists slots (
    id              bigserial primary key,
    experience_name text        not null check (length(trim(experience_name)) > 0),
    starts_at       timestamptz not null,
    capacity        integer     not null check (capacity > 0)
);
create index if not exists slots_by_experience on slots (experience_name, starts_at);

create table if not exists holds (
    id           bigserial primary key,
    slot_id      bigint      not null references slots (id),
    user_id      text        not null,
    expires_at   timestamptz not null,
    confirmed_at timestamptz
);
create index if not exists open_holds_by_slot on holds (slot_id, expires_at) where confirmed_at is null;

create table if not exists bookings (
    id         bigserial primary key,
    slot_id    bigint      not null references slots (id),
    user_id    text        not null,
    hold_id    bigint unique references holds (id),
    created_at timestamptz not null default now()
);
create index if not exists bookings_by_slot on bookings (slot_id);

-- Stage 5: one row per Idempotency-Key; booking_id is set once the request succeeded.
create table if not exists idempotency_keys (
    key        text primary key,
    slot_id    bigint      not null,
    user_id    text        not null,
    booking_id bigint,
    created_at timestamptz not null default now()
);

-- Stage 6: a payment moves PENDING -> SUCCEEDED | FAILED, exactly once.
create table if not exists payments (
    id           bigserial primary key,
    hold_id      bigint      not null references holds (id),
    amount_cents integer     not null check (amount_cents > 0),
    status       text        not null check (status in ('PENDING', 'SUCCEEDED', 'FAILED')),
    charge_id    text,
    booking_id   bigint,
    created_at   timestamptz not null default now()
);
-- At most one payment per hold can be in progress or succeeded.
create unique index if not exists one_live_payment_per_hold on payments (hold_id) where status in ('PENDING', 'SUCCEEDED');
create index if not exists pending_payments on payments (created_at) where status = 'PENDING';
