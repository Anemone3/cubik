import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';

const api = fileURLToPath(new URL('../../', import.meta.url));
const readTest = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const tempRoot = realpathSync(tmpdir());
const scratch = realpathSync(mkdtempSync(join(tempRoot, 'cubik-schema-')));
const migrationsFolder = join(api, 'drizzle');
const dbPath = join(scratch, 'checks.sqlite');

function plans(db) {
  const errors = [];
  const verifyPlan = (label, query, params, ...expected) => {
    try {
      const details = db
        .prepare(`EXPLAIN QUERY PLAN ${query}`)
        .all(...params)
        .map((step) => step.detail);
      assert.ok(db.prepare(query).all(...params).length > 0, label);
      process.stdout.write(`${label}: ${details.join(' | ')}\n`);
      for (const pattern of expected) {
        assert.match(
          details.join('\n').replaceAll('COVERING INDEX', 'INDEX'),
          pattern,
          label,
        );
      }
    } catch (error) {
      errors.push(error);
    }
  };

  verifyPlan(
    'Hijos por nombre y cursor',
    `
    SELECT id, name FROM files
    WHERE location_id = ? AND parent_id = ? AND deleted_at IS NULL AND name_key > ?
    ORDER BY name_key LIMIT 30
  `,
    ['share-0', 2, 'documento'],
    /SEARCH files USING INDEX files_live_child_name/,
  );
  verifyPlan(
    'Raíz de carpeta compartida',
    `
    SELECT id, name FROM files WHERE location_id = ? AND parent_id IS NULL AND deleted_at IS NULL
    ORDER BY name_key LIMIT 30
  `,
    ['share-0'],
    /SEARCH files USING INDEX files_live_root_name/,
  );
  verifyPlan(
    'Hijos por tamaño',
    `
    SELECT f.id, v.size_bytes FROM files f JOIN file_versions v ON v.file_id = f.id AND v.is_current = 1
    WHERE f.location_id = ? AND f.parent_id = ? AND f.deleted_at IS NULL
    ORDER BY v.size_bytes DESC, f.id DESC LIMIT 30
  `,
    ['share-0', 2],
    /SEARCH f USING INDEX files_(live_child_name|parent|live_children_modified)/,
    /SEARCH v USING INDEX file_versions_current/,
  );
  verifyPlan(
    'Hijos por fecha y cursor',
    `
    SELECT id, name FROM files WHERE location_id = ? AND parent_id = ? AND deleted_at IS NULL
      AND (modified_at, id) < (?, ?) ORDER BY modified_at DESC, id DESC LIMIT 30
  `,
    ['share-0', 2, 1700000999000, 0],
    /SEARCH files USING INDEX files_live_children_modified/,
  );
  verifyPlan(
    'Exploración por dispositivo y fecha',
    `
    SELECT f.id, f.name FROM storage_volumes v JOIN storage_locations l ON l.volume_id = v.id
    JOIN files f ON f.location_id = l.id
    WHERE v.device_id = ? AND f.deleted_at IS NULL AND f.modified_at > ?
    ORDER BY f.modified_at DESC, f.id DESC LIMIT 30
  `,
    ['device-2', 1700000950000],
    /SEARCH v USING/,
    /SEARCH l USING/,
    /SEARCH f USING INDEX files_location_modified/,
  );
  verifyPlan(
    'Nombre exacto',
    `
    SELECT id FROM files WHERE deleted_at IS NULL AND search_name = ? ORDER BY id LIMIT 30
  `,
    ['factura-000001.pdf'],
    /SEARCH files USING INDEX files_live_name/,
  );
  verifyPlan(
    'Prefijo normalizado',
    `
    SELECT id, name FROM files WHERE deleted_at IS NULL AND search_name >= ? AND search_name < ?
    ORDER BY search_name, id LIMIT 30
  `,
    ['video-', 'video.'],
    /SEARCH files USING INDEX files_live_name.*search_name>\? AND search_name<\?/,
  );
  verifyPlan(
    'Subcadena global',
    `
    SELECT f.id FROM file_search JOIN files f ON f.id = file_search.rowid
    WHERE file_search MATCH ? LIMIT 30
  `,
    ['"cacion"'],
    /SCAN file_search VIRTUAL TABLE INDEX.*M/,
    /SEARCH f USING .*\(.*(?:id|rowid)=\?\)/,
  );
  verifyPlan(
    'Subcadena y dispositivo',
    `
    SELECT f.id FROM file_search JOIN files f ON f.id = file_search.rowid
    JOIN storage_locations l ON l.id = f.location_id JOIN storage_volumes v ON v.id = l.volume_id
    WHERE file_search MATCH ? AND v.device_id = ? LIMIT 30
  `,
    ['"cacion"', 'device-2'],
    /SCAN file_search VIRTUAL TABLE INDEX.*M/,
  );
  verifyPlan(
    'Subcadena corta en un dispositivo',
    `
    SELECT f.id FROM storage_volumes v JOIN storage_locations l ON l.volume_id = v.id
    JOIN files f ON f.location_id = l.id
    WHERE v.device_id = ? AND f.deleted_at IS NULL AND f.modified_at > ? AND instr(f.search_name, ?) > 0
    ORDER BY f.modified_at DESC, f.id DESC LIMIT 30
  `,
    ['device-2', 1700000950000, 'vi'],
    /SEARCH f USING INDEX files_location_modified/,
  );
  verifyPlan(
    'Recientes por extensión con cursor',
    `
    SELECT id FROM files WHERE deleted_at IS NULL AND extension = ? AND (modified_at, id) < (?, ?)
    ORDER BY modified_at DESC, id DESC LIMIT 30
  `,
    ['pdf', 1700000999000, 0],
    /SEARCH files USING INDEX files_live_extension/,
  );
  verifyPlan(
    'Recientes globales',
    `
    SELECT id FROM files WHERE deleted_at IS NULL AND modified_at >= ? ORDER BY modified_at DESC, id DESC LIMIT 30
  `,
    [1700000950000],
    /SEARCH files USING INDEX files_live_modified/,
  );
  verifyPlan(
    'Papelera por fecha',
    `
    SELECT id FROM files WHERE deleted_at >= ? ORDER BY deleted_at DESC, id DESC LIMIT 30
  `,
    [1700010000000],
    /SEARCH files USING INDEX files_deleted/,
  );
  verifyPlan(
    'MIME, tamaño y rango de fechas',
    `
    SELECT f.id FROM file_versions v JOIN files f ON f.id = v.file_id
    WHERE v.is_current = 1 AND v.mime_type = ? AND v.size_bytes >= ? AND v.size_bytes < ?
      AND f.deleted_at IS NULL AND f.modified_at >= ?
    ORDER BY v.size_bytes, v.id LIMIT 30
  `,
    ['application/pdf', 1000000, 5000000, 1700000000100],
    /SEARCH v USING INDEX file_versions_current_mime_size/,
  );
  verifyPlan(
    'Archivo superior a 4 GB',
    `
    SELECT id FROM file_versions WHERE is_current = 1 AND size_bytes > ? ORDER BY size_bytes, id LIMIT 30
  `,
    [4294967296],
    /SEARCH file_versions USING INDEX file_versions_current_size/,
  );
  verifyPlan(
    'Checksum de una versión',
    `
    SELECT file_id FROM file_versions WHERE checksum_algorithm = ? AND checksum = ?
  `,
    ['sha256', (1001).toString(16).padStart(64, '0')],
    /SEARCH file_versions USING INDEX file_versions_checksum_lookup/,
  );
  verifyPlan(
    'Rangos en caché por versión',
    `
    SELECT object_key FROM cache_entries WHERE version_id = ? AND offset_bytes <= ? AND invalidated_at IS NULL
    ORDER BY offset_bytes DESC LIMIT 30
  `,
    [1020, 100],
    /SEARCH cache_entries USING INDEX/,
  );
  verifyPlan(
    'Candidatos LRU sin archivos fijados',
    `
    SELECT c.id FROM cache_entries c JOIN file_versions v ON v.id = c.version_id
    WHERE NOT EXISTS (SELECT 1 FROM pinned_files p WHERE p.file_id = v.file_id)
    ORDER BY c.last_accessed_at, c.id LIMIT 30
  `,
    [],
    /SCAN c USING INDEX cache_entries_lru/,
    /SEARCH p USING INDEX/,
  );
  verifyPlan(
    'Caché vencida',
    `
    SELECT id FROM cache_entries WHERE expires_at <= ? ORDER BY expires_at, id LIMIT 30
  `,
    [150000],
    /SEARCH cache_entries USING INDEX cache_entries_expiration/,
  );
  verifyPlan(
    'Variantes de preview por versión',
    `
    SELECT object_key FROM file_previews WHERE version_id = ? AND kind = ? ORDER BY variant
  `,
    [1020, 'thumbnail'],
    /SEARCH file_previews USING INDEX/,
  );
  verifyPlan(
    'Entrega diferida',
    `
    SELECT id FROM transfers WHERE destination_device_id = ?
      AND staged_at IS NOT NULL AND delivered_at IS NULL AND canceled_at IS NULL
    ORDER BY staged_at, id LIMIT 30
  `,
    ['device-5'],
    /SEARCH transfers USING INDEX transfers_pending_delivery/,
  );
  verifyPlan(
    'Subidas incompletas',
    `
    SELECT id FROM upload_sessions WHERE completed_at IS NULL AND canceled_at IS NULL AND expires_at <= ?
    ORDER BY expires_at, id LIMIT 30
  `,
    [11000],
    /SEARCH upload_sessions USING INDEX upload_sessions_incomplete/,
  );
  verifyPlan(
    'Partes recibidas de una sesión',
    `
    SELECT part_number, checksum FROM upload_parts WHERE session_id = ? ORDER BY part_number
  `,
    ['upload-transfer-5'],
    /SEARCH upload_parts USING INDEX/,
  );
  verifyPlan(
    'Reanudación por checkpoint',
    `
    SELECT sequence FROM file_changes WHERE device_id = ? AND epoch = ? AND sequence > ?
    ORDER BY sequence LIMIT 30
  `,
    ['device-1', 'fixture-epoch', 4300],
    /SEARCH file_changes USING INDEX.*sequence>\?/,
  );
  verifyPlan(
    'Trabajos listos o abandonados',
    leaseCandidate,
    [{ now: 250 }],
    /SEARCH jobs USING INDEX jobs_ready/,
    /SEARCH jobs USING INDEX jobs_expired_lease/,
  );
  if (errors.length > 0)
    throw new AggregateError(errors, 'Planes de consulta inesperados');
}

const leaseCandidate = `
  SELECT id FROM (
    SELECT id, priority, run_at FROM jobs WHERE finished_at IS NULL
      AND lease_expires_at IS NULL AND attempt_count < max_attempts AND run_at <= $now
    UNION ALL
    SELECT id, priority, run_at FROM jobs WHERE finished_at IS NULL
      AND lease_expires_at <= $now AND attempt_count < max_attempts AND run_at <= $now
  ) ORDER BY priority DESC, run_at, id LIMIT 1
`;

const claimLease = `
  UPDATE jobs SET lease_owner = $owner, lease_expires_at = $expiry,
    attempt_count = attempt_count + 1, started_at = coalesce(started_at, $now)
  WHERE id = (${leaseCandidate})
  RETURNING id, lease_owner, attempt_count
`;

function verifyLeases(db) {
  const other = new DatabaseSync(dbPath);
  const claim = (connection, owner, now, expiry) =>
    connection.prepare(claimLease).get({ owner, now, expiry });
  const complete = (connection, owner, attempt, now) =>
    connection
      .prepare(
        `
    UPDATE jobs SET finished_at = ?, outcome = 'done', lease_owner = NULL, lease_expires_at = NULL
    WHERE idempotency_key = 'atomic' AND lease_owner = ? AND attempt_count = ? AND lease_expires_at > ?
  `,
      )
      .run(now, owner, attempt, now).changes;

  try {
    other.exec('PRAGMA busy_timeout = 0');
    db.exec(`
      INSERT INTO jobs (kind, idempotency_key, created_at, run_at, max_attempts)
      VALUES ('lease-test', 'atomic', 1, 2, 2), ('lease-test', 'exhausted', 1, 39, 1);
    `);
    db.exec('BEGIN IMMEDIATE');
    assert.equal(claim(db, 'worker-a', 2, 20).attempt_count, 1);
    assert.throws(() => claim(other, 'worker-b', 2, 21), /database is locked/);
    db.exec('COMMIT');
    assert.equal(claim(other, 'worker-b', 2, 21), undefined);
    assert.equal(claim(other, 'worker-b', 20, 40).attempt_count, 2);
    assert.equal(complete(db, 'worker-a', 1, 21), 0);
    assert.equal(complete(other, 'worker-b', 2, 21), 1);
    assert.equal(claim(db, 'worker-a', 39, 41).attempt_count, 1);
    assert.equal(claim(other, 'worker-b', 41, 42), undefined);
    assert.equal(
      other
        .prepare(
          `
      SELECT count(*) AS count FROM jobs WHERE finished_at IS NULL
        AND lease_expires_at <= 41 AND attempt_count = max_attempts
    `,
        )
        .get().count,
      1,
    );
  } finally {
    other.close();
  }
}

function verifyFilesAndSearch(db) {
  const search = (phrase) =>
    db
      .prepare('SELECT rowid FROM file_search WHERE file_search MATCH ?')
      .all(phrase)
      .map(({ rowid }) => rowid);
  const integrityCheck = () =>
    db.exec(
      "INSERT INTO file_search(file_search, rank) VALUES ('integrity-check', 1)",
    );

  assert.deepEqual(search('"factura-000001.pdf"'), [1001]);
  assert.ok(search('"vid"').includes(1002));
  assert.throws(
    () => db.exec("UPDATE files SET uid = 'different' WHERE id = 1001"),
    /identity is immutable/,
  );
  assert.throws(
    () => db.exec('UPDATE files SET parent_id = 1001 WHERE id = 1'),
    /parent must be a directory/,
  );
  assert.throws(
    () => db.exec('UPDATE files SET parent_id = 21 WHERE id = 1001'),
    /FOREIGN KEY/,
  );
  assert.throws(
    () =>
      db.exec(
        'UPDATE files SET parent_id = 2 WHERE id = 1; UPDATE files SET parent_id = 1 WHERE id = 2;',
      ),
    /hierarchy cycle/,
  );
  db.exec('UPDATE files SET parent_id = NULL WHERE id = 1');
  assert.throws(
    () =>
      db.exec(
        'UPDATE files SET name_key = (SELECT name_key FROM files WHERE id = 1) WHERE id = 2',
      ),
    /UNIQUE/,
  );

  db.exec(`
    INSERT INTO files (id, uid, location_id, parent_id, kind, name, name_key, search_name, modified_at)
    VALUES (200001, 'files-test', 'share-0', 2, 'file', 'Acentúado.pdf', 'acentúado.pdf', 'acentuado.pdf', 1);
  `);
  assert.deepEqual(search('"centuad"'), [200001]);
  assert.throws(
    () =>
      db.exec(`
    INSERT INTO files (id, uid, location_id, parent_id, kind, name, name_key, search_name, modified_at)
    VALUES (200002, 'duplicate-child', 'share-0', 2, 'file', 'ACENTÚADO.pdf', 'acentúado.pdf', 'acentuado.pdf', 1);
  `),
    /UNIQUE/,
  );
  db.exec(
    "UPDATE files SET name = 'InformeRenombrado.pdf', search_name = 'informerenombrado.pdf', name_key = 'informerenombrado.pdf' WHERE id = 200001",
  );
  assert.deepEqual(search('"centuad"'), []);
  assert.deepEqual(search('"renombrado"'), [200001]);
  db.exec('UPDATE files SET deleted_at = 2 WHERE id = 200001');
  assert.deepEqual(search('"renombrado"'), []);
  db.exec('UPDATE files SET deleted_at = NULL WHERE id = 200001');
  assert.deepEqual(search('"renombrado"'), [200001]);
  assert.deepEqual(search('"re"'), []);
  assert.equal(
    db
      .prepare(
        "SELECT id FROM files WHERE id = 200001 AND instr(search_name, 're') > 0",
      )
      .get().id,
    200001,
  );
  db.exec(
    "INSERT INTO file_search(file_search, rowid, search_name) VALUES ('delete', 200001, 'informerenombrado.pdf')",
  );
  assert.throws(integrityCheck, /malformed|corrupt/i);
  db.exec(
    "BEGIN IMMEDIATE; INSERT INTO file_search(file_search) VALUES ('rebuild'); COMMIT;",
  );
  integrityCheck();
  assert.deepEqual(search('"renombrado"'), [200001]);
  db.exec('DELETE FROM files WHERE id = 200001');
  assert.deepEqual(search('"renombrado"'), []);
  integrityCheck();

  db.exec(`
    INSERT INTO files (id, uid, location_id, kind, name, name_key, search_name, modified_at)
    VALUES (200003, 'another-logical-file', 'share-0', 'file', 'Duplicate.pdf', 'duplicate.pdf', 'duplicate.pdf', 1);
    INSERT INTO file_versions (uid, file_id, version_number, is_current, size_bytes, checksum_algorithm, checksum, created_at)
    SELECT 'duplicate-content', 200003, 1, 1, size_bytes, checksum_algorithm, checksum, 1
    FROM file_versions WHERE id = 1001;
  `);
  assert.equal(
    db
      .prepare(
        `
    SELECT count(DISTINCT f.uid) AS copies FROM file_versions v JOIN files f ON f.id = v.file_id
    WHERE v.checksum_algorithm = 'sha256' AND v.checksum = (SELECT checksum FROM file_versions WHERE id = 1001)
  `,
      )
      .get().copies,
    2,
  );
  assert.throws(
    () =>
      db.exec("UPDATE file_versions SET checksum = 'other' WHERE id = 1001"),
    /immutable/,
  );
  assert.throws(
    () =>
      db.exec(`
    INSERT INTO file_versions (uid, file_id, version_number, is_current, size_bytes, checksum_algorithm, checksum, created_at)
    VALUES ('second-current', 200003, 2, 1, 4, 'sha256', 'abcdef', 1);
  `),
    /UNIQUE/,
  );
  assert.throws(
    () =>
      db.exec(`
    INSERT INTO file_versions (uid, file_id, version_number, is_current, size_bytes, checksum_algorithm, checksum, created_at)
    VALUES ('unsafe-size', 200003, 2, 0, 9007199254740992, 'sha256', 'abcdef', 1);
  `),
    /file_versions_size/,
  );
  db.exec(`
    INSERT INTO file_versions (uid, file_id, version_number, is_current, size_bytes, created_at)
    VALUES ('hash-pending', 200003, 2, 0, 4, 1);
    UPDATE file_versions SET checksum_algorithm = 'sha256', checksum = 'completed' WHERE uid = 'hash-pending';
  `);
  assert.throws(
    () =>
      db.exec(
        "UPDATE file_versions SET checksum_algorithm = NULL, checksum = NULL WHERE uid = 'hash-pending'",
      ),
    /immutable/,
  );
}

function verifyPairing(db) {
  db.exec(`
    INSERT INTO pairing_tokens (id, token_hash, created_by, allowed_device_kind, created_at, expires_at)
    VALUES ('pairing-test', 'hash-token', 'owner', 'computer', 1, 10);
  `);
  const consume = db.prepare(`
    UPDATE pairing_tokens SET consumed_at = $now, consumed_by = $device
    WHERE token_hash = 'hash-token' AND created_at <= $now AND expires_at > $now
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND (allowed_device_kind IS NULL OR allowed_device_kind = (SELECT kind FROM devices WHERE id = $device))
    RETURNING id
  `);
  assert.equal(consume.get({ device: 'device-0', now: 10 }), undefined);
  db.exec(`
    BEGIN IMMEDIATE;
    INSERT INTO devices (id, user_id, kind, name, created_at)
    VALUES ('paired', 'owner', 'computer', 'Paired device', 2);
  `);
  assert.equal(consume.get({ device: 'paired', now: 2 }).id, 'pairing-test');
  db.exec(`
    INSERT INTO device_credentials (id, device_id, secret_hash, created_at)
    VALUES ('paired-credential', 'paired', 'hash-device', 2);
    COMMIT;
  `);
  assert.equal(consume.get({ device: 'device-0', now: 3 }), undefined);
}

function verifyStagingAndUploads(db) {
  const pending = 'transfer-1';
  db.exec(`
    INSERT INTO cache_entries (
      version_id, offset_bytes, size_bytes, object_key, checksum_algorithm, checksum, created_at, last_accessed_at, expires_at
    ) VALUES (1001, 0, 1, 'staged-1', 'sha256', 'abcdef', 1, 2, 3);
  `);
  assert.throws(
    () =>
      db.exec(
        "UPDATE cache_entries SET size_bytes = 7000000000 WHERE object_key = 'staged-1'",
      ),
    /exceeds file version/,
  );
  db.exec('DELETE FROM cache_entries WHERE expires_at <= 5');
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS count FROM cache_entries WHERE object_key = 'staged-1'",
      )
      .get().count,
    0,
  );
  assert.equal(
    db
      .prepare('SELECT staging_object_key AS key FROM transfers WHERE id = ?')
      .get(pending).key,
    'staged-1',
  );
  assert.throws(
    () => db.prepare('DELETE FROM transfers WHERE id = ?').run(pending),
    /pending staged delivery/,
  );
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT OR REPLACE INTO transfers SELECT * FROM transfers WHERE id = ?',
        )
        .run(pending),
    /pending staged delivery/,
  );
  assert.throws(
    () =>
      db
        .prepare(
          'UPDATE transfers SET staged_at = NULL, staging_object_key = NULL WHERE id = ?',
        )
        .run(pending),
    /pending staged delivery/,
  );
  assert.throws(
    () =>
      db
        .prepare(
          'UPDATE transfers SET destination_location_id = ? WHERE id = ?',
        )
        .run('share-0', 'transfer-17'),
    /another device|pending staged delivery/,
  );
  db.prepare('UPDATE transfers SET delivered_at = 300 WHERE id = ?').run(
    pending,
  );
  db.prepare('UPDATE transfers SET staging_object_key = NULL WHERE id = ?').run(
    pending,
  );
  assert.throws(
    () =>
      db
        .prepare('UPDATE transfers SET delivered_at = NULL WHERE id = ?')
        .run(pending),
    /terminal transfer/,
  );
  db.exec(
    "UPDATE transfers SET canceled_at = 300, staging_object_key = NULL WHERE id = 'transfer-7'",
  );

  db.exec(`
    INSERT INTO storage_reservations (transfer_id, size_bytes, created_at, expires_at) VALUES ('transfer-2', 5000, 1, 100);
    INSERT INTO upload_sessions (id, transfer_id, protocol, idempotency_key, created_at, expires_at)
    VALUES ('multipart-test', 'transfer-2', 'multipart', 'request-1', 1, 100);
    INSERT INTO upload_sessions (id, transfer_id, protocol, idempotency_key, committed_offset, partial_object_key, created_at, expires_at)
    VALUES ('tus-test', 'transfer-2', 'tus', 'request-2', 4096, 'partial-test', 1, 100);
  `);
  const part = db.prepare(`
    INSERT INTO upload_parts (session_id, part_number, offset_bytes, size_bytes, checksum_algorithm, checksum, object_key, received_at)
    VALUES ('multipart-test', ?, ?, 1000, 'sha256', 'abcdef', ?, 2)
    ON CONFLICT(session_id, part_number) DO NOTHING
  `);
  assert.equal(part.run(2, 1000, 'second').changes, 1);
  assert.equal(part.run(1, 0, 'first').changes, 1);
  assert.equal(part.run(2, 1000, 'retry').changes, 0);
  assert.equal(
    db
      .prepare(
        "SELECT committed_offset FROM upload_sessions WHERE id = 'tus-test'",
      )
      .get().committed_offset,
    4096,
  );
}

function verifySyncGenerations(db) {
  const insertGeneration = db.prepare(
    "INSERT INTO sync_generations (device_id, epoch, registered_at) VALUES ('device-1', ?, 6000)",
  );
  const change = db.prepare(`
    INSERT INTO file_changes (device_id, epoch, sequence, kind, file_uid, received_at, tombstone_at)
    VALUES ('device-1', ?, 1, 'deletion', 'already-gone', 6001, 6000)
    ON CONFLICT(device_id, epoch, sequence) DO NOTHING
  `);
  assert.throws(() => insertGeneration.run('after-reinstall'), /UNIQUE/);
  db.exec(`
    BEGIN IMMEDIATE;
    UPDATE sync_generations SET retired_at = 6000
      WHERE device_id = 'device-1' AND epoch = 'fixture-epoch';
  `);
  insertGeneration.run('after-reinstall');
  db.exec('COMMIT');
  assert.throws(() => change.run('fixture-epoch'), /not active/);
  assert.equal(change.run('after-reinstall').changes, 1);
  assert.equal(change.run('after-reinstall').changes, 0);
  db.exec(
    "UPDATE sync_generations SET checkpoint = 1 WHERE device_id = 'device-1' AND epoch = 'after-reinstall'",
  );
  assert.throws(
    () =>
      db.exec(
        "UPDATE sync_generations SET checkpoint = 0 WHERE device_id = 'device-1' AND epoch = 'after-reinstall'",
      ),
    /cannot rewind/,
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS count FROM file_changes WHERE device_id = 'device-1' AND sequence = 1",
      )
      .get().count,
    2,
  );
}

function verifyMigration(db) {
  migrate(drizzle({ client: db }), { migrationsFolder });
  const history = db
    .prepare('SELECT * FROM __drizzle_migrations ORDER BY id')
    .all();
  assert.equal(history.length, 1);
  assert.match(history[0].name, /_initial_root$/);

  const schemaObjects = db.prepare(
    'SELECT type, name, sql FROM sqlite_schema ORDER BY name',
  );
  const schemaBefore = schemaObjects.all();
  const rootTables = db
    .prepare(
      `
    SELECT name FROM pragma_table_list
    WHERE schema = 'main' AND type = 'table'
      AND name NOT LIKE 'sqlite_%' AND name <> '__drizzle_migrations'
  `,
    )
    .all();
  assert.equal(rootTables.length, 25);
  assert.ok(
    schemaBefore.some(
      ({ type, name }) => type === 'view' && name === 'file_search_content',
    ),
  );
  assert.ok(
    schemaBefore.some(
      ({ type, name, sql }) =>
        type === 'table' && name === 'file_search' && /USING fts5/.test(sql),
    ),
  );
  assert.equal(
    schemaBefore.filter(({ type }) => type === 'trigger').length,
    18,
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);

  db.exec(`BEGIN; ${readTest('fixtures.sql')}\nCOMMIT;`);
  const reopened = new DatabaseSync(dbPath);
  try {
    migrate(drizzle({ client: reopened }), { migrationsFolder });
    assert.deepEqual(
      reopened.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all(),
      history,
    );
    assert.deepEqual(
      reopened.prepare(schemaObjects.sourceSQL).all(),
      schemaBefore,
    );
    assert.equal(
      reopened.prepare("SELECT name FROM devices WHERE id = 'device-1'").get()
        .name,
      'Computer 1',
    );
    assert.equal(
      reopened
        .prepare('SELECT rowid FROM file_search WHERE file_search MATCH ?')
        .get('"factura-000001.pdf"').rowid,
      1001,
    );
  } finally {
    reopened.close();
  }
  process.stdout.write(
    'Migración inicial aplicada y omitida al reabrir la base con datos\n',
  );
}

function verifySchemaMismatch() {
  const mismatch = new DatabaseSync(':memory:');
  try {
    mismatch.exec(
      "CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT); INSERT INTO users VALUES (1, 'old-user');",
    );
    assert.throws(
      () => migrate(drizzle({ client: mismatch }), { migrationsFolder }),
      (error) => /users.*already exists/i.test(error.cause?.message),
    );
    assert.equal(
      mismatch.prepare('SELECT username FROM users WHERE id = 1').get()
        .username,
      'old-user',
    );
    assert.equal(
      mismatch
        .prepare(
          "SELECT count(*) AS count FROM sqlite_schema WHERE name = 'network_settings'",
        )
        .get().count,
      0,
    );
  } finally {
    mismatch.close();
  }
}

let db;
try {
  verifySchemaMismatch();
  db = new DatabaseSync(dbPath);
  db.exec(
    'PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 1000;',
  );
  verifyMigration(db);
  db.exec('ANALYZE;');
  assert.equal(
    db.prepare("SELECT count(*) AS count FROM files WHERE kind = 'file'").get()
      .count,
    100000,
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  process.stdout.write(
    `SQLite ${db.prepare('SELECT sqlite_version() AS version').get().version}, 100 000 archivos\n`,
  );
  plans(db);
  verifyFilesAndSearch(db);
  verifyPairing(db);
  verifyStagingAndUploads(db);
  verifySyncGenerations(db);
  verifyLeases(db);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  process.stdout.write(
    'FTS5, versiones, pairing, staging, subidas, generaciones y leases verificados\n',
  );
} finally {
  db?.close();
  assert.equal(dirname(realpathSync(scratch)), tempRoot);
  assert.equal(realpathSync(scratch), scratch);
  rmSync(scratch, { recursive: true, force: true });
}
