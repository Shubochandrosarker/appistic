CREATE TABLE appistic_stripe_accounts (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  customer_id text NOT NULL UNIQUE,
  session_id text,
  session_interval text
);
--> statement-breakpoint
CREATE TABLE appistic_stripe_subscriptions (
  subscription_id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL,
  access_until timestamptz
);
--> statement-breakpoint
CREATE INDEX appistic_stripe_subscriptions_user_idx ON appistic_stripe_subscriptions(user_id);
--> statement-breakpoint
CREATE TABLE appistic_stripe_events (
  event_id text PRIMARY KEY
);
