/**
 * One-off: upsert translation_cache from the LOCAL docker DB into the PROD (Supabase) DB.
 *
 *   local  ← api-localepack-ai/.env            (docker Postgres, published on 127.0.0.1:5432)
 *   prod   ← api-localepack-ai/.env.prod.api   (Supabase, via DATABASE_URL)
 *
 * Upsert key: UNIQUE (sourceHash, modelVersion). The serial `id` is NOT copied
 * (prod keeps its own ids; order_translations.translationCacheId FK is prod-local).
 * On conflict: UPDATE sourceText + translations, bump updatedAt.
 *
 * Usage: node scripts/sync-translation-cache.cjs
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

function readEnv(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

const ROOT = path.resolve(__dirname, '..');
const localEnv = readEnv(path.join(ROOT, '.env'));
const prodEnv = readEnv(path.join(ROOT, '.env.prod.api'));

// Local: connect to the published docker port on the host.
const localHost =
  !localEnv.DATABASE_HOST || localEnv.DATABASE_HOST === 'api-localepack-postgres'
    ? '127.0.0.1'
    : localEnv.DATABASE_HOST;
const localCfg = {
  host: localHost,
  port: Number(localEnv.DATABASE_PORT || 5432),
  database: localEnv.DATABASE_NAME,
  user: localEnv.DATABASE_USERNAME,
  password: localEnv.DATABASE_PASSWORD,
};

// Prod: prefer DATABASE_URL (Supabase pooler / sslmode encoded), else discrete vars.
const prodCfg = prodEnv.DATABASE_URL
  ? { connectionString: prodEnv.DATABASE_URL, ssl: { rejectUnauthorized: false } }
  : {
      host: prodEnv.DATABASE_HOST,
      port: Number(prodEnv.DATABASE_PORT || 5432),
      database: prodEnv.DATABASE_NAME,
      user: prodEnv.DATABASE_USERNAME,
      password: prodEnv.DATABASE_PASSWORD,
      ssl: { rejectUnauthorized: false },
    };

const COLS = ['sourceHash', 'sourceText', 'translations', 'modelVersion', 'createdAt', 'updatedAt'];
const BATCH = 200;

async function main() {
  const local = new Client(localCfg);
  const prod = new Client(prodCfg);
  await local.connect();
  console.log(`✓ connected LOCAL  ${localCfg.host}:${localCfg.port}/${localCfg.database}`);
  await prod.connect();
  const who = await prod.query('SELECT current_database() AS db, inet_server_addr() AS addr');
  console.log(`✓ connected PROD   ${who.rows[0].db} @ ${who.rows[0].addr || '(pooler)'}`);

  // Safety: verify prod schema before writing.
  const tbl = await prod.query("SELECT to_regclass('public.translation_cache') AS t");
  if (!tbl.rows[0].t) throw new Error('PROD has no translation_cache table — aborting.');
  const uniq = await prod.query(
    "SELECT 1 FROM pg_indexes WHERE tablename='translation_cache' AND indexdef ILIKE '%UNIQUE%' AND indexdef ILIKE '%sourceHash%' AND indexdef ILIKE '%modelVersion%'",
  );
  if (!uniq.rowCount)
    throw new Error('PROD translation_cache missing UNIQUE(sourceHash, modelVersion) — aborting.');

  const beforeRes = await prod.query('SELECT count(*)::int AS n FROM translation_cache');
  const before = beforeRes.rows[0].n;

  const src = await local.query(
    'SELECT "sourceHash","sourceText",translations,"modelVersion","createdAt","updatedAt" FROM translation_cache ORDER BY id',
  );
  console.log(`local rows to sync: ${src.rows.length} | prod rows before: ${before}`);

  let inserted = 0;
  let updated = 0;
  await prod.query('BEGIN');
  try {
    for (let i = 0; i < src.rows.length; i += BATCH) {
      const slice = src.rows.slice(i, i + BATCH);
      const params = [];
      const tuples = slice.map((r, j) => {
        const base = j * COLS.length;
        params.push(
          r.sourceHash,
          r.sourceText,
          r.translations,
          r.modelVersion,
          r.createdAt,
          r.updatedAt,
        );
        return `($${base + 1},$${base + 2},$${base + 3}::jsonb,$${base + 4},$${base + 5},$${base + 6})`;
      });
      const sql =
        `INSERT INTO translation_cache ("sourceHash","sourceText","translations","modelVersion","createdAt","updatedAt") ` +
        `VALUES ${tuples.join(',')} ` +
        `ON CONFLICT ("sourceHash","modelVersion") DO UPDATE SET ` +
        `"sourceText"=EXCLUDED."sourceText", translations=EXCLUDED.translations, "updatedAt"=now() ` +
        `RETURNING (xmax = 0) AS inserted`;
      const res = await prod.query(sql, params);
      for (const row of res.rows) row.inserted ? inserted++ : updated++;
      process.stdout.write(`\r  upserted ${Math.min(i + BATCH, src.rows.length)}/${src.rows.length}`);
    }
    await prod.query('COMMIT');
  } catch (e) {
    await prod.query('ROLLBACK');
    throw e;
  }
  process.stdout.write('\n');

  const afterRes = await prod.query('SELECT count(*)::int AS n FROM translation_cache');
  console.log(`\n=== DONE ===`);
  console.log(`inserted (new):   ${inserted}`);
  console.log(`updated (existing): ${updated}`);
  console.log(`prod rows: ${before} → ${afterRes.rows[0].n}`);

  await local.end();
  await prod.end();
}

main().catch(async e => {
  console.error('\nSYNC FAILED:', e.code || '', e.message);
  process.exit(1);
});
