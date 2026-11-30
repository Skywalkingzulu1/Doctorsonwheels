#!/usr/bin/env node
/**
 * One-time provisioning for Supabase Auth logins.
 *
 * docs/config.js now verifies passwords with Supabase Auth (GoTrue) instead of
 * trusting the Profiles table, so every existing profile needs a matching
 * auth.users entry. Run this once, right after this change is deployed.
 *
 *   SUPABASE_URL="https://<project-ref>.supabase.co" \
 *   SUPABASE_SERVICE_ROLE_KEY="<service_role key>" \
 *   node scripts/provision-auth-users.mjs --invite
 *
 * Modes
 *   --invite             Email each user an invite; they pick their own password on
 *                        reset_password.html. Recommended. Requires SMTP configured
 *                        under Supabase -> Authentication -> Emails.
 *   --password <value>   Create accounts with a shared temporary password, already
 *                        confirmed (demo accounts, no email needed). Everyone should
 *                        then use "Forgot password" on the login page.
 *   --dry-run            List what would happen; change nothing.
 *
 * Options
 *   --redirect <url>     Origin used for invite links, e.g. https://docsonwheels.co.za
 *                        (defaults to the Supabase Site URL).
 *
 * Read the key from Project Settings -> API -> service_role. It is only sent to
 * your own project's Admin API; never put it in docs/ or commit it.
 */

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
};

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const inviteMode = flag('--invite');
const tempPassword = option('--password');
const redirect = option('--redirect');
const dryRun = flag('--dry-run');

function fail(message) {
  console.error('error: ' + message);
  process.exit(1);
}

if (!SUPABASE_URL) fail('SUPABASE_URL is not set');
if (!dryRun && !SERVICE_KEY) fail('SUPABASE_SERVICE_ROLE_KEY is not set');
if (inviteMode && tempPassword) fail('use either --invite or --password, not both');
if (!inviteMode && !tempPassword && !dryRun) fail('pass --invite or --password <value>');
if (tempPassword && tempPassword.length < 6) fail('temporary password must be at least 6 characters');

const headers = {
  apikey: SERVICE_KEY,
  Authorization: 'Bearer ' + SERVICE_KEY,
  'Content-Type': 'application/json'
};

async function getProfiles() {
  const res = await fetch(
    SUPABASE_URL + '/rest/v1/Profiles?select=email,name,role&order=id.asc&limit=5000',
    { headers }
  );
  if (!res.ok) {
    fail('could not read Profiles (' + res.status + '): ' + (await res.text()).slice(0, 300));
  }
  return res.json();
}

async function createAccount(profile) {
  const body = inviteMode
    ? { email: profile.email }
    : { email: profile.email, password: tempPassword, email_confirm: true };
  if (redirect) body.redirect_to = redirect.replace(/\/+$/, '') + '/reset_password.html';

  const endpoint = inviteMode ? '/auth/v1/invite' : '/auth/v1/admin/users';
  const res = await fetch(SUPABASE_URL + endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });

  if (res.ok) return { status: 'created' };

  const text = (await res.text()).slice(0, 300);
  // GoTrue answers 422 (or 400 on older versions) when the user already exists.
  if (res.status === 422 || res.status === 400) {
    if (/already|exists|registered/i.test(text)) return { status: 'exists' };
  }
  return { status: 'failed', detail: res.status + ' ' + text };
}

const profiles = await getProfiles();
const seen = new Set();
const targets = [];

for (const row of profiles) {
  const email = String(row.email || '').trim().toLowerCase();
  if (!email || !email.includes('@') || seen.has(email)) continue;
  seen.add(email);
  targets.push({ email, name: row.name, role: row.role });
}

console.log(targets.length + ' profile email(s) found; mode: ' + (inviteMode ? 'invite' : 'password') + (dryRun ? ' (dry run)' : ''));

const counts = { created: 0, exists: 0, failed: 0 };

for (const profile of targets) {
  if (dryRun) {
    console.log('  would create ' + profile.email + '  [' + (profile.role || '?') + ']');
    continue;
  }
  const result = await createAccount(profile);
  counts[result.status] = (counts[result.status] || 0) + 1;
  const suffix = result.detail ? '  ' + result.detail : '';
  console.log('  ' + result.status + '  ' + profile.email + suffix);
}

if (!dryRun) {
  console.log(
    '\ncreated: ' + counts.created + ', already existed: ' + counts.exists + ', failed: ' + counts.failed
  );
  if (counts.failed) process.exitCode = 1;
  if (!inviteMode) {
    console.log('Everyone now signs in with the temporary password; ask them to use "Forgot password" to set their own.');
  }
}
