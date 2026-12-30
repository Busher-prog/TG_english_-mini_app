-- Lumi plans and AI credits (stage T8a): plans with limits managed by the platform owner, AI
-- credits (monthly from the plan, bought packs), a log of every AI operation with tokens and cost,
-- a platform budget that stops new AI requests, and requests from teachers who want another plan.
-- Additive: teachers without a plan row get the configured default plan.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- One row: plans, prices, limits, AI model, prices per token and the budget. Validated by the server.
CREATE TABLE platform_config(
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text);

CREATE TABLE teacher_plans(
  teacher_id uuid PRIMARY KEY REFERENCES teachers ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('free', 'essential', 'pro', 'expert')),
  note text CHECK (length(note) <= 300),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text);

-- Bought (or granted) AI lessons. Spent after the monthly credits of the plan.
CREATE TABLE ai_credit_grants(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  credits integer NOT NULL CHECK (credits BETWEEN 1 AND 10000),
  remaining integer NOT NULL CHECK (remaining >= 0 AND remaining <= credits),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text);
CREATE INDEX ai_credit_grants_open ON ai_credit_grants(teacher_id) WHERE remaining > 0;

-- Every AI request: who, for which lesson, the model, tokens, cost and what happened to the credit.
CREATE TABLE ai_operations(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  student_id uuid REFERENCES students ON DELETE SET NULL,
  lesson_id uuid REFERENCES lessons ON DELETE SET NULL,
  operation text NOT NULL CHECK (operation IN ('lesson_pack')),
  model text NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'running', 'succeeded', 'failed', 'cancelled')),
  credit_status text NOT NULL CHECK (credit_status IN ('reserved', 'charged', 'refunded')),
  credit_source text NOT NULL CHECK (credit_source IN ('plan', 'purchased')),
  grant_id uuid REFERENCES ai_credit_grants ON DELETE SET NULL,
  period text NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  input_tokens integer CHECK (input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  -- Worst case while running (it holds the budget), the real figure once done.
  estimated_cost_eur numeric(10, 5) NOT NULL CHECK (estimated_cost_eur >= 0),
  actual_cost_eur numeric(10, 5) CHECK (actual_cost_eur >= 0),
  cards integer CHECK (cards >= 0),
  error text CHECK (length(error) <= 300),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE(teacher_id, idempotency_key));
-- Two clicks at once cannot start two generations for the same lesson.
CREATE UNIQUE INDEX ai_operations_one_active ON ai_operations(teacher_id, lesson_id, operation) WHERE status IN ('reserved', 'running');
CREATE INDEX ai_operations_by_time ON ai_operations(created_at);
CREATE INDEX ai_operations_by_teacher ON ai_operations(teacher_id, period);

-- «Хочу этот тариф»: the owner switches the plan by hand (no online payment yet).
CREATE TABLE plan_requests(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('free', 'essential', 'pro', 'expert')),
  reason text NOT NULL CHECK (reason IN ('students', 'ai', 'feature', 'manual')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz);
CREATE UNIQUE INDEX plan_requests_one_open ON plan_requests(teacher_id, plan) WHERE status = 'open';

COMMIT;
