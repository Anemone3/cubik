INSERT INTO users (id, created_at) VALUES ('owner', 1);

WITH RECURSIVE numbers(n) AS (VALUES (0) UNION ALL SELECT n + 1 FROM numbers WHERE n < 15)
INSERT INTO devices (id, user_id, kind, name, created_at)
SELECT 'device-' || n, 'owner', 'computer', 'Computer ' || n, 1 FROM numbers;

INSERT INTO storage_volumes (id, device_id, volume_key)
SELECT 'volume-' || id, id, 'volume-0' FROM devices;

WITH RECURSIVE numbers(n) AS (VALUES (0) UNION ALL SELECT n + 1 FROM numbers WHERE n < 31)
INSERT INTO storage_locations (id, volume_id, location_key, name, relative_root, name_policy)
SELECT 'share-' || n, 'volume-device-' || (n / 2), 'k-' || n, 'Share ' || n, '.', 'nfc-casefold' FROM numbers;

WITH RECURSIVE numbers(n) AS (VALUES (0) UNION ALL SELECT n + 1 FROM numbers WHERE n < 639)
INSERT INTO files (id, uid, location_id, kind, name, name_key, search_name, modified_at)
SELECT n + 1, 'dir-' || n, 'share-' || (n / 20), 'directory',
  printf('folder %03d', n), printf('folder %03d', n), printf('folder %03d', n), 1
FROM numbers;

WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 100000),
data AS (
  SELECT n, n % 640 AS folder,
    CASE n % 5 WHEN 0 THEN 'webp' WHEN 1 THEN 'pdf' WHEN 2 THEN 'mp4'
      WHEN 3 THEN 'zip' ELSE 'txt' END AS extension,
    CASE n % 13 WHEN 0 THEN 'informe' WHEN 1 THEN 'factura' WHEN 2 THEN 'vídeo'
      WHEN 3 THEN 'vacaciones' WHEN 4 THEN 'música' ELSE 'documento' END AS base_name
  FROM numbers
),
entries AS (
  SELECT *, printf('%s-%06d.%s', base_name, n, extension) AS name FROM data
)
INSERT INTO files (id, uid, location_id, parent_id, kind, name, name_key, search_name, extension, modified_at, deleted_at)
SELECT n + 1000, 'entry-' || n, 'share-' || (folder / 20), folder + 1, 'file',
  name, name, replace(replace(name, 'í', 'i'), 'ú', 'u'), extension,
  1700000000000 + (n * 1373) % 1000000,
  CASE WHEN n % 53 = 0 THEN 1700010000000 + n END
FROM entries;

INSERT INTO file_versions (
  id, uid, file_id, version_number, is_current, size_bytes, mime_type, checksum_algorithm, checksum, created_at
)
SELECT id, 'revision-' || uid, id, 1, 1,
  CASE WHEN id % 127 = 0 THEN 5368709120 + id ELSE 1024 + (id * 65521) % 67108864 END,
  CASE extension WHEN 'webp' THEN 'image/webp' WHEN 'pdf' THEN 'application/pdf'
    WHEN 'mp4' THEN 'video/mp4' WHEN 'zip' THEN 'application/zip' ELSE 'text/plain' END,
  'sha256', printf('%064x', id), modified_at
FROM files WHERE kind = 'file';

INSERT INTO file_versions (
  uid, file_id, version_number, is_current, size_bytes, mime_type, checksum_algorithm, checksum, created_at
)
SELECT 'past-' || uid, file_id, 0, 0, size_bytes / 2, mime_type, 'sha256',
  printf('%064x', id + 200000), created_at - 1000
FROM file_versions WHERE id % 10 = 0;

INSERT INTO file_locations (version_id, location_id, relative_path, path_key, verified_at)
SELECT f.id, f.location_id, d.name || '/' || f.name, d.name_key || '/' || f.name_key, f.modified_at
FROM files f JOIN files d ON d.id = f.parent_id WHERE f.deleted_at IS NULL;

INSERT INTO cache_entries (
  version_id, offset_bytes, size_bytes, object_key, checksum_algorithm, checksum, created_at, last_accessed_at, expires_at
)
SELECT v.id, 0, min(v.size_bytes, 1048576), 'cached-' || v.id, 'sha256', v.checksum, 10, v.id,
  CASE WHEN v.id % 3 = 0 THEN 100000 + v.id END
FROM file_versions v WHERE v.is_current = 1 AND v.id % 17 = 0;

INSERT INTO file_previews (
  version_id, kind, variant, format, width, height, object_key, size_bytes,
  checksum_algorithm, checksum, generated_at
)
SELECT id, 'thumbnail', '320px', 'webp', 320, 240, 'preview-' || id, 5000,
  'sha256', printf('%064x', id + 600000), created_at
FROM file_versions WHERE is_current = 1 AND id % 17 = 0;

INSERT INTO pinned_files (file_id, user_id, created_at)
SELECT file_id, 'owner', created_at FROM file_versions WHERE is_current = 1 AND id % 101 = 0;

WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 1600)
INSERT INTO transfers (
  id, source_device_id, destination_device_id, destination_location_id,
  destination_relative_path, idempotency_key, expected_size_bytes, checksum_algorithm,
  checksum, staging_object_key, created_at, staged_at, delivered_at
)
SELECT 'transfer-' || n, 'device-0', 'device-' || (n % 16), 'share-' || ((n % 16) * 2),
  'target-' || n, 'transfer-' || n, 5000, 'sha256', printf('%064x', n),
  'staged-' || n, 1, 100 + n, CASE WHEN n % 7 > 1 THEN 10000 + n END
FROM numbers;

INSERT INTO upload_sessions (id, transfer_id, protocol, idempotency_key, created_at, expires_at, completed_at)
SELECT 'upload-' || id, id, 'multipart', 'initial', created_at, 20000 + staged_at, staged_at FROM transfers
UNION ALL
SELECT 'previous-' || id, id, 'multipart', 'retry', created_at, 10000 + staged_at, NULL
FROM transfers WHERE delivered_at IS NULL;

INSERT INTO upload_parts (session_id, part_number, offset_bytes, size_bytes, checksum_algorithm, checksum, object_key, received_at)
SELECT id, 1, 0, 2000, 'sha256', 'fixture-part-one', 'part-1-' || id, 2 FROM upload_sessions
UNION ALL
SELECT id, 2, 2000, 3000, 'sha256', 'fixture-part-two', 'part-2-' || id, 3
FROM upload_sessions WHERE completed_at IS NOT NULL;

WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 20000)
INSERT INTO jobs (
  kind, idempotency_key, priority, created_at, run_at, max_attempts, attempt_count,
  lease_owner, lease_expires_at, started_at, finished_at, outcome
)
SELECT 'fixture', 'job-' || n, n % 10, 1, n + 100, 3,
  CASE WHEN n % 20 = 0 THEN 1 ELSE 0 END,
  CASE WHEN n % 20 = 0 THEN 'fixture-worker' END,
  CASE WHEN n % 20 = 0 THEN n + 120 END,
  CASE WHEN n % 20 = 0 THEN n + 110 END,
  CASE WHEN n % 20 BETWEEN 2 AND 18 THEN n + 110 END,
  CASE WHEN n % 20 BETWEEN 2 AND 18 THEN 'done' END
FROM numbers;

INSERT INTO sync_generations (device_id, epoch, registered_at, checkpoint)
VALUES ('device-1', 'fixture-epoch', 1, 4300);

WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 5000)
INSERT INTO file_changes (device_id, epoch, sequence, kind, file_uid, received_at)
SELECT 'device-1', 'fixture-epoch', n, 'index', 'entry-' || n, n + 2 FROM numbers;
