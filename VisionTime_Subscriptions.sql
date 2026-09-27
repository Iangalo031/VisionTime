-- VisionTime SaaS billing and platform-administration migration.
-- Apply once in Neon after the existing VisionTime migrations.

CREATE TABLE IF NOT EXISTS platform_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS company_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  plan_code text NOT NULL DEFAULT 'TRIAL' CHECK (plan_code IN ('TRIAL', 'MONTHLY', 'ANNUAL', 'BRANCH_ADD_ON')),
  status text NOT NULL DEFAULT 'TRIALING' CHECK (status IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'SUSPENDED', 'EXPIRED')),
  branch_limit integer NOT NULL DEFAULT 1 CHECK (branch_limit >= 1 AND branch_limit <= 500),
  trial_starts_at timestamptz NOT NULL DEFAULT now(),
  trial_ends_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  current_period_starts_at timestamptz,
  current_period_ends_at timestamptz,
  cancelled_at timestamptz,
  provider text CHECK (provider IN ('PAYMONGO', 'PAYPAL', 'MANUAL')),
  provider_subscription_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS company_subscriptions_status_idx ON company_subscriptions(status, trial_ends_at, current_period_ends_at);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES company_subscriptions(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('PAYMONGO', 'PAYPAL', 'MANUAL')),
  provider_reference text NOT NULL,
  amount_centavos integer NOT NULL CHECK (amount_centavos > 0),
  currency text NOT NULL DEFAULT 'PHP',
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'REFUNDED', 'CANCELLED')),
  plan_code text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider, provider_reference)
);

CREATE INDEX IF NOT EXISTS subscription_payments_company_created_idx ON subscription_payments(company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('WINDOWS', 'RASPBERRY_PI')),
  version text NOT NULL,
  download_url text NOT NULL,
  sha256 text,
  instructions text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(platform, version)
);

CREATE OR REPLACE FUNCTION visiontime_touch_subscription_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

DROP TRIGGER IF EXISTS company_subscriptions_touch_updated_at ON company_subscriptions;
CREATE TRIGGER company_subscriptions_touch_updated_at
BEFORE UPDATE ON company_subscriptions
FOR EACH ROW EXECUTE FUNCTION visiontime_touch_subscription_updated_at();

-- Existing tenants receive the same 30-day trial upon migration.
INSERT INTO company_subscriptions (company_id, plan_code, status, branch_limit, trial_starts_at, trial_ends_at)
SELECT c.id, 'TRIAL', 'TRIALING', 1, now(), now() + interval '30 days'
FROM companies c
LEFT JOIN company_subscriptions s ON s.company_id = c.id
WHERE s.company_id IS NULL AND c.deleted_at IS NULL;

-- Add your own VisionTime owner account after sign-up:
-- INSERT INTO platform_admins (email, display_name) VALUES ('you@example.com', 'VisionTime Owner');
