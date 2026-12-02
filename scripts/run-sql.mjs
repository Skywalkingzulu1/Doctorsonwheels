#!/usr/bin/env node
/**
 * Apply a SQL file to the linked Supabase project without Docker.
 *
 * `supabase db push` needs Docker (and therefore WSL2 + firmware virtualization),
 * which is not available on every machine. This script does the same work over
 * HTTPS via the Supabase Management API, so all it needs is a Personal Access
 * Token: https://supabase.com/dashboard/account/tokens
 *
 * Usage:
 *   SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/run-sql.mjs supabase/migrations/20261201120000_reset_id_sequences.sql
 *
 * The token is read from SUPABASE_ACCESS_TOKEN only. It is never printed.
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const sqlPath = process.argv[2] ?? process.env.SUPABASE_SQL_FILE;

function usage(message) {
  console.error(`error: ${message}`);
  console.error('usage: SUPABASE_ACCESS_TOKEN=... node scripts/run-sql.mjs <file.sql>');
  process.exit(1);
}

if (!TOKEN) {
  usage('SUPABASE_ACCESS_TOKEN is not set (create one at https://supabase.com/dashboard/account/tokens)');
}
if (!sqlPath) usage('no SQL file given');

/** Resolve the project ref from the CLI's link file, or an env override. */
async function projectRef() {
  if (process.env.SUPABASE_PROJECT_REF) return process.env.SUPABASE_PROJECT_REF;
  const linkFile = path.resolve('supabase/.temp/linked-project.json');
  if (existsSync(linkFile)) {
    const link = JSON.parse(await readFile(linkFile, 'utf8'));
    if (link.ref) return link.ref;
  }
  usage('no project ref: run `supabase link --project-ref <ref>` or set SUPABASE_PROJECT_REF');
}

const ref = await projectRef();
const sql = await readFile(sqlPath, 'utf8');

console.log(`project: ${ref}`);
console.log(`file:    ${sqlPath} (${sql.length} bytes)`);

const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ query: sql }),
});

const body = await res.text();

if (!res.ok) {
  // 401/403 => token problem; 400 => SQL error (the message is in the body).
  console.error(`HTTP ${res.status} ${res.statusText}`);
  console.error(body);
  process.exit(1);
}

console.log('OK');
try {
  console.log(JSON.stringify(JSON.parse(body), null, 2));
} catch {
  console.log(body);
}
