#!/usr/bin/env node
/**
 * Call admin order endpoints (retry, reprocess, confirm-payment, refund) using .env for ADMIN_API_KEY and BACKEND_DOMAIN.
 * Usage:
 *   npm run admin:retry -- <order-uuid>
 *   npm run admin:retry-lang -- <lang-code> <order-uuid>
 *   npm run admin:reprocess -- <order-uuid>
 *   npm run admin:confirm-payment -- <order-uuid>
 *   npm run admin:refund -- <order-uuid>
 */
const path = require('path');
const envFile = process.env.ENV_FILE || '.env';
require('dotenv').config({ path: path.resolve(__dirname, '..', envFile) });

const action = process.argv[2];
const arg1 = process.argv[3];
const arg2 = process.argv[4];

const baseUrl =
  (process.env.BACKEND_DOMAIN || 'http://localhost:3000').replace(/\/$/, '') +
  '/api/v1';
const adminKey = process.env.ADMIN_API_KEY;

if (!action || !arg1) {
  console.error('Usage:');
  console.error('  npm run admin:<action> -- <order-uuid>');
  console.error('  npm run admin:retry-lang -- <lang-code> <order-uuid>');
  console.error('Actions: retry, retry-lang, reprocess, reset, cancel, confirm-payment, refund');
  process.exit(1);
}

if (!adminKey) {
  console.error('Missing ADMIN_API_KEY in .env');
  process.exit(1);
}

const endpointMap = {
  'retry': 'admin-retry',
  'retry-lang': 'admin-retry-lang',
  'reprocess': 'admin-reprocess',
  'reset': 'admin-reset',
  'cancel': 'admin-cancel',
  'confirm-payment': 'admin-confirm-payment',
  'refund': 'admin-refund',
};
const endpoint = endpointMap[action];
if (!endpoint) {
  console.error('Action must be "retry", "retry-lang", "reprocess", "reset", "cancel", "confirm-payment", or "refund"');
  process.exit(1);
}

const languageCode = action === 'retry-lang' ? arg1 : undefined;
const orderUUID = action === 'retry-lang' ? arg2 : arg1;

if (action === 'retry-lang' && !orderUUID) {
  console.error('Usage: npm run admin:retry-lang -- <lang-code> <order-uuid>');
  process.exit(1);
}

const url =
  action === 'retry-lang'
    ? `${baseUrl}/orders/${orderUUID}/${endpoint}/${languageCode}`
    : `${baseUrl}/orders/${orderUUID}/${endpoint}`;

(async () => {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'x-admin-api-key': adminKey },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error(res.status, body.message || body.error || res.statusText);
      process.exit(1);
    }
    console.log(body.message || body);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
})();
