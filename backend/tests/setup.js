// Loaded before every test file (npm test → --import). Hosts in most tests
// predate the paywall and expect the old 14-day trial; tests of the paywall
// set new_host_trial_days back to 0 through the admin pricing.
process.env.NEW_HOST_TRIAL_DAYS ??= "14";
// Tests always pay in Bleiben's test mode, never against a Razorpay account
// that a local .env may configure (dotenv doesn't override set variables).
process.env.BILLING_RAZORPAY_KEY_ID = "";
process.env.BILLING_RAZORPAY_KEY_SECRET = "";
// Tests never upload to a real Cloudinary account that a local .env may configure;
// photos go to the local /media store (tests/cloudinary.test.js uses a fake API).
process.env.CLOUDINARY_URL = "";
process.env.CLOUDINARY_CLOUD_NAME = "";
process.env.CLOUDINARY_API_KEY = "";
process.env.CLOUDINARY_API_SECRET = "";
