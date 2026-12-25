-- Lumi Teacher, stage T6: payers, tariffs, charges, payments, packages, «Я оплатил» (TEACHER_SPEC §8).
-- Additive only. Money is stored in whole minor units (cents, kopiykas); currencies are never added up.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- Who pays: a parent (own Telegram, linked by a separate one-time link) or the student themself.
-- Financial messages go only to a linked, confirmed payer and never to a child whose payer is a parent.
CREATE TABLE payers(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('parent', 'student')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- kind = 'student': the student who pays for themself; messages use the student's Telegram.
  student_id uuid,
  telegram_id bigint UNIQUE,
  locale text NOT NULL DEFAULT 'ru' CHECK (locale IN ('ru', 'uk', 'en')),
  timezone text NOT NULL,
  paused_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, id),
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE,
  CHECK ((kind = 'student') = (student_id IS NOT NULL)),
  CHECK (kind = 'parent' OR telegram_id IS NULL)
);
CREATE UNIQUE INDEX payers_self ON payers(student_id) WHERE student_id IS NOT NULL;
CREATE INDEX payers_by_teacher ON payers(teacher_id);

CREATE TABLE payer_links(
  token_hash bytea PRIMARY KEY,
  payer_id uuid NOT NULL REFERENCES payers ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz);
CREATE INDEX payer_links_by_payer ON payer_links(payer_id);

-- Tariff of a student. Changing it closes the current row (replaced_at) and starts a new one:
-- charges already made keep their amounts.
CREATE TABLE billing_plans(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  student_id uuid NOT NULL,
  payer_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('lesson', 'package', 'month')),
  currency text NOT NULL CHECK (currency IN ('EUR', 'UAH', 'USD')),
  price_minor bigint NOT NULL CHECK (price_minor BETWEEN 0 AND 100000000),
  package_size int CHECK (package_size BETWEEN 1 AND 200),
  month_day int CHECK (month_day BETWEEN 1 AND 28),
  due_days int NOT NULL DEFAULT 3 CHECK (due_days BETWEEN 0 AND 60),
  missed text NOT NULL DEFAULT 'ask' CHECK (missed IN ('free', 'charge', 'ask')),
  starts_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id, payer_id) REFERENCES payers(teacher_id, id),
  CHECK (kind <> 'package' OR package_size IS NOT NULL),
  CHECK (kind <> 'month' OR month_day IS NOT NULL)
);
CREATE UNIQUE INDEX billing_plans_current ON billing_plans(student_id) WHERE replaced_at IS NULL;

-- A package of lessons. pending until its charge is paid in full, then active; closed when used up
-- or closed by the teacher. Opening packages (moved from Notion) start active with lessons already used.
CREATE TABLE packages(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  student_id uuid NOT NULL,
  payer_id uuid NOT NULL,
  size int NOT NULL CHECK (size BETWEEN 1 AND 200),
  used_before int NOT NULL DEFAULT 0 CHECK (used_before >= 0 AND used_before <= size),
  currency text NOT NULL CHECK (currency IN ('EUR', 'UAH', 'USD')),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'closed')),
  opening boolean NOT NULL DEFAULT false,
  expires_on date,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  UNIQUE (teacher_id, id),
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id, payer_id) REFERENCES payers(teacher_id, id)
);
CREATE INDEX packages_by_student ON packages(student_id, state);

-- What the payer owes. paid = sum of allocations. A wrong charge is voided, never deleted.
CREATE TABLE charges(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  student_id uuid NOT NULL,
  payer_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('lesson', 'missed', 'month', 'package', 'opening', 'manual')),
  currency text NOT NULL CHECK (currency IN ('EUR', 'UAH', 'USD')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000),
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 200),
  event_id uuid REFERENCES events ON DELETE SET NULL,
  period text CHECK (period ~ '^\d{4}-\d{2}$'),
  package_id uuid REFERENCES packages ON DELETE SET NULL,
  due_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  voided_at timestamptz,
  void_reason text,
  history jsonb NOT NULL DEFAULT '[]',
  UNIQUE (teacher_id, id),
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id, payer_id) REFERENCES payers(teacher_id, id)
);
-- One charge per lesson and student, and one per month and student, whatever the request keys.
CREATE UNIQUE INDEX charges_one_per_lesson ON charges(event_id, student_id) WHERE event_id IS NOT NULL AND voided_at IS NULL;
CREATE UNIQUE INDEX charges_one_per_month ON charges(student_id, period) WHERE kind = 'month' AND voided_at IS NULL;
CREATE UNIQUE INDEX charges_one_per_package ON charges(package_id) WHERE package_id IS NOT NULL AND voided_at IS NULL;
CREATE INDEX charges_by_payer ON charges(payer_id, currency) WHERE voided_at IS NULL;
CREATE INDEX charges_by_student ON charges(student_id, created_at DESC);

-- A lesson taken from a package. Reversing it (status corrected) sets reversed_at: history stays.
CREATE TABLE package_entries(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES packages ON DELETE CASCADE,
  event_id uuid REFERENCES events ON DELETE SET NULL,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('lesson', 'missed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz
);
CREATE UNIQUE INDEX package_entries_one_per_lesson ON package_entries(event_id, student_id) WHERE event_id IS NOT NULL AND reversed_at IS NULL;
CREATE INDEX package_entries_by_package ON package_entries(package_id) WHERE reversed_at IS NULL;

-- Money received (kind payment) or given back (kind refund), confirmed by the teacher by hand.
-- A mistake is voided with a reason and entered again; nothing is edited in place.
CREATE TABLE payments(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  payer_id uuid NOT NULL,
  student_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'refund')),
  currency text NOT NULL CHECK (currency IN ('EUR', 'UAH', 'USD')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000),
  paid_on date NOT NULL,
  method text NOT NULL CHECK (method IN ('transfer', 'card', 'cash', 'other')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  claim_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  voided_at timestamptz,
  void_reason text,
  UNIQUE (teacher_id, id),
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id, payer_id) REFERENCES payers(teacher_id, id)
);
CREATE INDEX payments_by_payer ON payments(payer_id, currency) WHERE voided_at IS NULL;
CREATE INDEX payments_by_teacher ON payments(teacher_id, paid_on);

CREATE TABLE payment_allocations(
  payment_id uuid NOT NULL REFERENCES payments ON DELETE CASCADE,
  charge_id uuid NOT NULL REFERENCES charges ON DELETE CASCADE,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (payment_id, charge_id)
);
CREATE INDEX payment_allocations_by_charge ON payment_allocations(charge_id);

-- A reminder the teacher sent: what it asked for. The «Я оплатил» button refers to it.
CREATE TABLE payment_requests(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  payer_id uuid NOT NULL REFERENCES payers ON DELETE CASCADE,
  currency text NOT NULL CHECK (currency IN ('EUR', 'UAH', 'USD')),
  charge_ids uuid[] NOT NULL,
  amount_minor bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX payment_requests_by_payer ON payment_requests(payer_id, created_at DESC);

-- «Я оплатил»: does not confirm money. The teacher confirms (a payment is entered) or rejects.
CREATE TABLE payment_claims(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  payer_id uuid NOT NULL REFERENCES payers ON DELETE CASCADE,
  request_id uuid NOT NULL UNIQUE REFERENCES payment_requests ON DELETE CASCADE,
  currency text NOT NULL,
  amount_minor bigint NOT NULL,
  charge_ids uuid[] NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text
);
CREATE INDEX payment_claims_pending ON payment_claims(teacher_id) WHERE status = 'pending';

-- The queue carries messages to payers too, independent of student_id (TEACHER_SPEC §9).
ALTER TABLE outbox ADD COLUMN payer_id uuid REFERENCES payers ON DELETE CASCADE;
ALTER TABLE outbox DROP CONSTRAINT outbox_one_recipient;
ALTER TABLE outbox ADD CONSTRAINT outbox_one_recipient CHECK (num_nonnulls(student_id, teacher_id, payer_id) = 1);
CREATE INDEX outbox_by_payer ON outbox(payer_id);

-- What the attendance mark did for money, shown next to the mark (charge, package, free, no_package, decide).
ALTER TABLE event_attendees ADD COLUMN billing text CHECK (billing IN ('charge', 'package', 'free', 'no_package', 'decide'));
COMMIT;
