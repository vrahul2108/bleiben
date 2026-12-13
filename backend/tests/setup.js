// Loaded before every test file (npm test → --import). Hosts in most tests
// predate the paywall and expect the old 14-day trial; tests of the paywall
// set new_host_trial_days back to 0 through the admin pricing.
process.env.NEW_HOST_TRIAL_DAYS ??= "14";
// Tests always pay in Bleiben's test mode, never against a Razorpay account
// that a local .env may configure (dotenv doesn't override set variables).
process.env.BILLING_RAZORPAY_KEY_ID = "";
process.env.BILLING_RAZORPAY_KEY_SECRET = "";
