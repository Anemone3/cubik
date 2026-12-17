CREATE TABLE `network_settings` (
	`id` integer PRIMARY KEY,
	`provider` text NOT NULL,
	`scope` text NOT NULL,
	`base_url` text NOT NULL,
	`provider_config` text,
	CONSTRAINT `network_settings_provider_scope` UNIQUE(`provider`,`scope`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY DEFAULT 1,
	`cache_limit_bytes` integer,
	`staging_limit_bytes` integer,
	CONSTRAINT "settings_singleton" CHECK("id" = 1),
	CONSTRAINT "settings_cache_limit" CHECK("cache_limit_bytes" IS NULL OR (typeof("cache_limit_bytes") = 'integer' AND "cache_limit_bytes" BETWEEN 0 AND 9007199254740991)),
	CONSTRAINT "settings_staging_limit" CHECK("staging_limit_bytes" IS NULL OR (typeof("staging_limit_bytes") = 'integer' AND "staging_limit_bytes" BETWEEN 0 AND 9007199254740991))
);
--> statement-breakpoint
CREATE TABLE `user_identities` (
	`id` integer PRIMARY KEY,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`scope` text NOT NULL,
	`subject` text NOT NULL,
	`email` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_user_identities_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`),
	CONSTRAINT `user_identities_provider_subject` UNIQUE(`provider`,`scope`,`subject`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY,
	`display_name` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `device_credentials` (
	`id` text PRIMARY KEY,
	`device_id` text NOT NULL,
	`secret_hash` text NOT NULL UNIQUE,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	CONSTRAINT `fk_device_credentials_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`),
	CONSTRAINT "device_credentials_expiry" CHECK("expires_at" > "created_at"),
	CONSTRAINT "device_credentials_revoked" CHECK("revoked_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE `device_endpoints` (
	`id` integer PRIMARY KEY,
	`device_id` text NOT NULL,
	`network_id` integer NOT NULL,
	`address` text NOT NULL,
	`external_node_id` text,
	`last_seen_at` integer,
	CONSTRAINT `fk_device_endpoints_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`),
	CONSTRAINT `fk_device_endpoints_network_id_network_settings_id_fk` FOREIGN KEY (`network_id`) REFERENCES `network_settings`(`id`),
	CONSTRAINT `device_endpoints_address` UNIQUE(`device_id`,`network_id`,`address`)
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer,
	`revoked_at` integer,
	CONSTRAINT `fk_devices_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `pairing_tokens` (
	`id` text PRIMARY KEY,
	`token_hash` text NOT NULL UNIQUE,
	`created_by` text NOT NULL,
	`allowed_device_kind` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`consumed_at` integer,
	`consumed_by` text,
	CONSTRAINT `fk_pairing_tokens_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_pairing_tokens_consumed_by_devices_id_fk` FOREIGN KEY (`consumed_by`) REFERENCES `devices`(`id`),
	CONSTRAINT "pairing_tokens_expiry" CHECK("expires_at" > "created_at"),
	CONSTRAINT "pairing_tokens_consumption" CHECK(
    ("consumed_at" IS NULL AND "consumed_by" IS NULL)
    OR ("consumed_at" IS NOT NULL AND "consumed_by" IS NOT NULL
        AND "consumed_at" >= "created_at" AND "consumed_at" < "expires_at"
        AND "revoked_at" IS NULL)
  ),
	CONSTRAINT "pairing_tokens_revoked" CHECK("revoked_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE `storage_locations` (
	`id` text PRIMARY KEY,
	`volume_id` text NOT NULL,
	`location_key` text NOT NULL,
	`name` text NOT NULL,
	`relative_root` text NOT NULL,
	`name_policy` text NOT NULL,
	`quota_bytes` integer,
	`retired_at` integer,
	CONSTRAINT `fk_storage_locations_volume_id_storage_volumes_id_fk` FOREIGN KEY (`volume_id`) REFERENCES `storage_volumes`(`id`),
	CONSTRAINT `storage_locations_volume_key` UNIQUE(`volume_id`,`location_key`),
	CONSTRAINT "storage_locations_quota" CHECK("quota_bytes" IS NULL OR (typeof("quota_bytes") = 'integer' AND "quota_bytes" BETWEEN 0 AND 9007199254740991))
);
--> statement-breakpoint
CREATE TABLE `storage_volumes` (
	`id` text PRIMARY KEY,
	`device_id` text NOT NULL,
	`volume_key` text NOT NULL,
	`label` text,
	`capacity_bytes` integer,
	`retired_at` integer,
	CONSTRAINT `fk_storage_volumes_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`),
	CONSTRAINT `storage_volumes_device_key` UNIQUE(`device_id`,`volume_key`),
	CONSTRAINT "storage_volumes_capacity" CHECK("capacity_bytes" IS NULL OR (typeof("capacity_bytes") = 'integer' AND "capacity_bytes" BETWEEN 0 AND 9007199254740991))
);
--> statement-breakpoint
CREATE TABLE `file_locations` (
	`id` integer PRIMARY KEY,
	`version_id` integer NOT NULL,
	`location_id` text NOT NULL,
	`relative_path` text NOT NULL,
	`path_key` text NOT NULL,
	`verified_at` integer,
	`removed_at` integer,
	CONSTRAINT `fk_file_locations_version_id_file_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `file_versions`(`id`),
	CONSTRAINT `fk_file_locations_location_id_storage_locations_id_fk` FOREIGN KEY (`location_id`) REFERENCES `storage_locations`(`id`)
);
--> statement-breakpoint
CREATE TABLE `file_previews` (
	`id` integer PRIMARY KEY,
	`version_id` integer NOT NULL,
	`kind` text NOT NULL,
	`variant` text NOT NULL,
	`format` text NOT NULL,
	`width` integer,
	`height` integer,
	`object_key` text NOT NULL UNIQUE,
	`size_bytes` integer NOT NULL,
	`checksum_algorithm` text NOT NULL,
	`checksum` text NOT NULL,
	`generated_at` integer NOT NULL,
	CONSTRAINT `fk_file_previews_version_id_file_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `file_versions`(`id`),
	CONSTRAINT `file_previews_variant` UNIQUE(`version_id`,`kind`,`variant`,`format`),
	CONSTRAINT "file_previews_object_key" CHECK(length("object_key") > 0 AND "object_key" NOT GLOB '*[^a-z0-9_-]*'),
	CONSTRAINT "file_previews_size" CHECK(typeof("size_bytes") = 'integer' AND "size_bytes" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "file_previews_dimensions" CHECK(
    ("width" IS NULL AND "height" IS NULL)
    OR (typeof("width") = 'integer' AND "width" > 0
        AND typeof("height") = 'integer' AND "height" > 0)
  )
);
--> statement-breakpoint
CREATE TABLE `file_versions` (
	`id` integer PRIMARY KEY,
	`uid` text NOT NULL UNIQUE,
	`file_id` integer NOT NULL,
	`version_number` integer NOT NULL,
	`is_current` integer NOT NULL,
	`size_bytes` integer NOT NULL,
	`mime_type` text,
	`checksum_algorithm` text,
	`checksum` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_file_versions_file_id_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `files`(`id`),
	CONSTRAINT `file_versions_file_number` UNIQUE(`file_id`,`version_number`),
	CONSTRAINT "file_versions_number" CHECK(typeof("version_number") = 'integer' AND "version_number" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "file_versions_size" CHECK(typeof("size_bytes") = 'integer' AND "size_bytes" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "file_versions_current_flag" CHECK("is_current" IN (0, 1)),
	CONSTRAINT "file_versions_checksum" CHECK(
    ("checksum_algorithm" IS NULL AND "checksum" IS NULL)
    OR ("checksum_algorithm" IS NOT NULL AND "checksum" IS NOT NULL
        AND length("checksum_algorithm") > 0 AND length("checksum") > 0)
  )
);
--> statement-breakpoint
CREATE TABLE `files` (
	`id` integer PRIMARY KEY,
	`uid` text NOT NULL UNIQUE,
	`location_id` text NOT NULL,
	`parent_id` integer,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`search_name` text NOT NULL,
	`extension` text,
	`modified_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_files_location_id_storage_locations_id_fk` FOREIGN KEY (`location_id`) REFERENCES `storage_locations`(`id`),
	CONSTRAINT `files_parent_same_location` FOREIGN KEY (`parent_id`,`location_id`) REFERENCES `files`(`id`,`location_id`),
	CONSTRAINT `files_id_location` UNIQUE(`id`,`location_id`),
	CONSTRAINT "files_name_present" CHECK(length("name") > 0 AND length("name_key") > 0 AND length("search_name") > 0),
	CONSTRAINT "files_not_own_parent" CHECK("parent_id" <> "id")
);
--> statement-breakpoint
CREATE TABLE `cache_entries` (
	`id` integer PRIMARY KEY,
	`version_id` integer NOT NULL,
	`offset_bytes` integer NOT NULL,
	`size_bytes` integer NOT NULL,
	`object_key` text NOT NULL UNIQUE,
	`checksum_algorithm` text NOT NULL,
	`checksum` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_accessed_at` integer NOT NULL,
	`expires_at` integer,
	`verified_at` integer,
	`invalidated_at` integer,
	CONSTRAINT `fk_cache_entries_version_id_file_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `file_versions`(`id`),
	CONSTRAINT `cache_entries_version_range` UNIQUE(`version_id`,`offset_bytes`,`size_bytes`),
	CONSTRAINT "cache_entries_object_key" CHECK(length("object_key") > 0 AND "object_key" NOT GLOB '*[^a-z0-9_-]*'),
	CONSTRAINT "cache_entries_range" CHECK(
    typeof("offset_bytes") = 'integer' AND "offset_bytes" BETWEEN 0 AND 9007199254740991 AND typeof("size_bytes") = 'integer' AND "size_bytes" BETWEEN 0 AND 9007199254740991
    AND "offset_bytes" + "size_bytes" <= 9007199254740991
  ),
	CONSTRAINT "cache_entries_last_access" CHECK("last_accessed_at" >= "created_at"),
	CONSTRAINT "cache_entries_expiration_order" CHECK("expires_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE `pinned_files` (
	`file_id` integer NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `pinned_files_pk` PRIMARY KEY(`file_id`, `user_id`),
	CONSTRAINT `fk_pinned_files_file_id_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `files`(`id`),
	CONSTRAINT `fk_pinned_files_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `storage_reservations` (
	`transfer_id` text PRIMARY KEY,
	`size_bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`released_at` integer,
	CONSTRAINT `fk_storage_reservations_transfer_id_transfers_id_fk` FOREIGN KEY (`transfer_id`) REFERENCES `transfers`(`id`),
	CONSTRAINT "storage_reservations_size" CHECK(typeof("size_bytes") = 'integer' AND "size_bytes" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "storage_reservations_expiry" CHECK("expires_at" > "created_at"),
	CONSTRAINT "storage_reservations_release" CHECK("released_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE `transfers` (
	`id` text PRIMARY KEY,
	`source_device_id` text NOT NULL,
	`destination_device_id` text NOT NULL,
	`destination_location_id` text NOT NULL,
	`destination_relative_path` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`expected_size_bytes` integer,
	`checksum_algorithm` text,
	`checksum` text,
	`staging_object_key` text UNIQUE,
	`created_at` integer NOT NULL,
	`staged_at` integer,
	`delivered_at` integer,
	`canceled_at` integer,
	CONSTRAINT `fk_transfers_source_device_id_devices_id_fk` FOREIGN KEY (`source_device_id`) REFERENCES `devices`(`id`),
	CONSTRAINT `fk_transfers_destination_device_id_devices_id_fk` FOREIGN KEY (`destination_device_id`) REFERENCES `devices`(`id`),
	CONSTRAINT `fk_transfers_destination_location_id_storage_locations_id_fk` FOREIGN KEY (`destination_location_id`) REFERENCES `storage_locations`(`id`),
	CONSTRAINT `transfers_source_request` UNIQUE(`source_device_id`,`idempotency_key`),
	CONSTRAINT "transfers_size" CHECK("expected_size_bytes" IS NULL OR (typeof("expected_size_bytes") = 'integer' AND "expected_size_bytes" BETWEEN 0 AND 9007199254740991)),
	CONSTRAINT "transfers_checksum_pair" CHECK(("checksum_algorithm" IS NULL) = ("checksum" IS NULL)),
	CONSTRAINT "transfers_staging_key" CHECK("staging_object_key" IS NULL OR (length("staging_object_key") > 0 AND "staging_object_key" NOT GLOB '*[^a-z0-9_-]*')),
	CONSTRAINT "transfers_verified_staging" CHECK(
    "staged_at" IS NULL OR (
      "staged_at" >= "created_at"
      AND "expected_size_bytes" IS NOT NULL AND "checksum" IS NOT NULL
      AND ("staging_object_key" IS NOT NULL OR "delivered_at" IS NOT NULL OR "canceled_at" IS NOT NULL)
    )
  ),
	CONSTRAINT "transfers_delivery" CHECK(
    "delivered_at" IS NULL OR (
      "staged_at" IS NOT NULL AND "delivered_at" >= "staged_at" AND "canceled_at" IS NULL
    )
  ),
	CONSTRAINT "transfers_cancellation" CHECK("canceled_at" >= coalesce("staged_at", "created_at"))
);
--> statement-breakpoint
CREATE TABLE `upload_parts` (
	`session_id` text NOT NULL,
	`part_number` integer NOT NULL,
	`offset_bytes` integer,
	`size_bytes` integer NOT NULL,
	`checksum_algorithm` text NOT NULL,
	`checksum` text NOT NULL,
	`object_key` text NOT NULL UNIQUE,
	`received_at` integer NOT NULL,
	CONSTRAINT `upload_parts_pk` PRIMARY KEY(`session_id`, `part_number`),
	CONSTRAINT `fk_upload_parts_session_id_upload_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `upload_sessions`(`id`),
	CONSTRAINT "upload_parts_number" CHECK(typeof("part_number") = 'integer' AND "part_number" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "upload_parts_size" CHECK(typeof("size_bytes") = 'integer' AND "size_bytes" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "upload_parts_offset" CHECK(
    "offset_bytes" IS NULL OR (
      typeof("offset_bytes") = 'integer' AND "offset_bytes" BETWEEN 0 AND 9007199254740991 AND "offset_bytes" + "size_bytes" <= 9007199254740991
    )
  ),
	CONSTRAINT "upload_parts_object_key" CHECK(length("object_key") > 0 AND "object_key" NOT GLOB '*[^a-z0-9_-]*')
);
--> statement-breakpoint
CREATE TABLE `upload_sessions` (
	`id` text PRIMARY KEY,
	`transfer_id` text NOT NULL,
	`protocol` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`committed_offset` integer,
	`partial_object_key` text UNIQUE,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`completed_at` integer,
	`canceled_at` integer,
	CONSTRAINT `fk_upload_sessions_transfer_id_transfers_id_fk` FOREIGN KEY (`transfer_id`) REFERENCES `transfers`(`id`),
	CONSTRAINT `upload_sessions_request` UNIQUE(`transfer_id`,`idempotency_key`),
	CONSTRAINT "upload_sessions_offset" CHECK("committed_offset" IS NULL OR (typeof("committed_offset") = 'integer' AND "committed_offset" BETWEEN 0 AND 9007199254740991)),
	CONSTRAINT "upload_sessions_object_key" CHECK("partial_object_key" IS NULL OR (length("partial_object_key") > 0 AND "partial_object_key" NOT GLOB '*[^a-z0-9_-]*')),
	CONSTRAINT "upload_sessions_expiry" CHECK("expires_at" > "created_at"),
	CONSTRAINT "upload_sessions_completion" CHECK(
    "completed_at" IS NULL OR ("completed_at" >= "created_at" AND "canceled_at" IS NULL)
  ),
	CONSTRAINT "upload_sessions_cancellation" CHECK("canceled_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY,
	`kind` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`transfer_id` text,
	`priority` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`run_at` integer NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer NOT NULL,
	`lease_owner` text,
	`lease_expires_at` integer,
	`started_at` integer,
	`finished_at` integer,
	`outcome` text,
	`last_error` text,
	CONSTRAINT `fk_jobs_transfer_id_transfers_id_fk` FOREIGN KEY (`transfer_id`) REFERENCES `transfers`(`id`),
	CONSTRAINT `jobs_kind_key` UNIQUE(`kind`,`idempotency_key`),
	CONSTRAINT "jobs_attempts" CHECK(
    typeof("attempt_count") = 'integer' AND "attempt_count" BETWEEN 0 AND 9007199254740991 AND typeof("max_attempts") = 'integer' AND "max_attempts" BETWEEN 0 AND 9007199254740991
    AND "max_attempts" > 0 AND "attempt_count" <= "max_attempts"
  ),
	CONSTRAINT "jobs_priority" CHECK(typeof("priority") = 'integer'),
	CONSTRAINT "jobs_lease_pair" CHECK(("lease_owner" IS NULL) = ("lease_expires_at" IS NULL)),
	CONSTRAINT "jobs_lease_active" CHECK(
    "lease_owner" IS NULL OR (
      "finished_at" IS NULL AND "attempt_count" > 0 AND "started_at" IS NOT NULL
      AND "lease_expires_at" > "started_at"
    )
  ),
	CONSTRAINT "jobs_outcome_pair" CHECK(("finished_at" IS NULL) = ("outcome" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `file_changes` (
	`device_id` text NOT NULL,
	`epoch` text NOT NULL,
	`sequence` integer NOT NULL,
	`kind` text NOT NULL,
	`file_uid` text NOT NULL,
	`version_id` integer,
	`received_at` integer NOT NULL,
	`tombstone_at` integer,
	CONSTRAINT `file_changes_pk` PRIMARY KEY(`device_id`, `epoch`, `sequence`),
	CONSTRAINT `fk_file_changes_version_id_file_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `file_versions`(`id`),
	CONSTRAINT `file_changes_generation` FOREIGN KEY (`device_id`,`epoch`) REFERENCES `sync_generations`(`device_id`,`epoch`),
	CONSTRAINT "file_changes_sequence" CHECK(typeof("sequence") = 'integer' AND "sequence" BETWEEN 0 AND 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE `sync_conflicts` (
	`id` integer PRIMARY KEY,
	`device_id` text NOT NULL,
	`epoch` text NOT NULL,
	`sequence` integer NOT NULL,
	`competing_version_id` integer,
	`kind` text NOT NULL,
	`detected_at` integer NOT NULL,
	`resolved_at` integer,
	`resolution` text,
	CONSTRAINT `fk_sync_conflicts_competing_version_id_file_versions_id_fk` FOREIGN KEY (`competing_version_id`) REFERENCES `file_versions`(`id`),
	CONSTRAINT `sync_conflicts_change` FOREIGN KEY (`device_id`,`epoch`,`sequence`) REFERENCES `file_changes`(`device_id`,`epoch`,`sequence`),
	CONSTRAINT "sync_conflicts_result" CHECK(
    ("resolved_at" IS NULL) = ("resolution" IS NULL) AND "resolved_at" >= "detected_at"
  )
);
--> statement-breakpoint
CREATE TABLE `sync_generations` (
	`device_id` text NOT NULL,
	`epoch` text NOT NULL,
	`registered_at` integer NOT NULL,
	`retired_at` integer,
	`checkpoint` integer,
	CONSTRAINT `sync_generations_pk` PRIMARY KEY(`device_id`, `epoch`),
	CONSTRAINT `fk_sync_generations_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`),
	CONSTRAINT "sync_generations_checkpoint" CHECK("checkpoint" IS NULL OR (typeof("checkpoint") = 'integer' AND "checkpoint" BETWEEN 0 AND 9007199254740991)),
	CONSTRAINT "sync_generations_retirement" CHECK("retired_at" >= "registered_at")
);
--> statement-breakpoint
CREATE TABLE `sync_scans` (
	`id` text PRIMARY KEY,
	`device_id` text NOT NULL,
	`epoch` text NOT NULL,
	`baseline_sequence` integer,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`outcome` text,
	CONSTRAINT `sync_scans_generation` FOREIGN KEY (`device_id`,`epoch`) REFERENCES `sync_generations`(`device_id`,`epoch`),
	CONSTRAINT "sync_scans_baseline" CHECK("baseline_sequence" IS NULL OR (typeof("baseline_sequence") = 'integer' AND "baseline_sequence" BETWEEN 0 AND 9007199254740991)),
	CONSTRAINT "sync_scans_result" CHECK(
    ("finished_at" IS NULL) = ("outcome" IS NULL) AND "finished_at" >= "started_at"
  )
);
--> statement-breakpoint
CREATE INDEX `user_identities_user` ON `user_identities` (`user_id`);--> statement-breakpoint
CREATE INDEX `device_credentials_device` ON `device_credentials` (`device_id`);--> statement-breakpoint
CREATE INDEX `device_endpoints_network_node` ON `device_endpoints` (`network_id`,`external_node_id`);--> statement-breakpoint
CREATE INDEX `devices_user` ON `devices` (`user_id`);--> statement-breakpoint
CREATE INDEX `pairing_tokens_creator` ON `pairing_tokens` (`created_by`);--> statement-breakpoint
CREATE INDEX `pairing_tokens_consumer` ON `pairing_tokens` (`consumed_by`) WHERE "pairing_tokens"."consumed_by" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `file_locations_active_path` ON `file_locations` (`location_id`,`path_key`) WHERE "file_locations"."removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX `file_locations_location` ON `file_locations` (`location_id`);--> statement-breakpoint
CREATE INDEX `file_locations_version` ON `file_locations` (`version_id`,`removed_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `file_versions_current` ON `file_versions` (`file_id`) WHERE "file_versions"."is_current" = 1;--> statement-breakpoint
CREATE INDEX `file_versions_checksum_lookup` ON `file_versions` (`checksum_algorithm`,`checksum`);--> statement-breakpoint
CREATE INDEX `file_versions_current_size` ON `file_versions` (`size_bytes`,`id`) WHERE "file_versions"."is_current" = 1;--> statement-breakpoint
CREATE INDEX `file_versions_current_mime_size` ON `file_versions` (`mime_type`,`size_bytes`,`id`) WHERE "file_versions"."is_current" = 1 AND "file_versions"."mime_type" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `files_live_child_name` ON `files` (`location_id`,`parent_id`,`name_key`) WHERE "files"."deleted_at" IS NULL AND "files"."parent_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `files_live_root_name` ON `files` (`location_id`,`name_key`) WHERE "files"."deleted_at" IS NULL AND "files"."parent_id" IS NULL;--> statement-breakpoint
CREATE INDEX `files_parent` ON `files` (`parent_id`,`location_id`);--> statement-breakpoint
CREATE INDEX `files_live_children_modified` ON `files` (`location_id`,`parent_id`,`modified_at`,`id`) WHERE "files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `files_location_modified` ON `files` (`location_id`,`modified_at`,`id`) WHERE "files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `files_live_name` ON `files` (`search_name`,`id`) WHERE "files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `files_live_modified` ON `files` (`modified_at`,`id`) WHERE "files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `files_live_extension` ON `files` (`extension`,`modified_at`,`id`) WHERE "files"."deleted_at" IS NULL AND "files"."extension" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `files_deleted` ON `files` (`deleted_at`,`id`) WHERE "files"."deleted_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `cache_entries_lru` ON `cache_entries` (`last_accessed_at`,`id`);--> statement-breakpoint
CREATE INDEX `cache_entries_expiration` ON `cache_entries` (`expires_at`,`id`) WHERE "cache_entries"."expires_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `pinned_files_user` ON `pinned_files` (`user_id`,`file_id`);--> statement-breakpoint
CREATE INDEX `storage_reservations_active` ON `storage_reservations` (`expires_at`,`transfer_id`) WHERE "storage_reservations"."released_at" IS NULL;--> statement-breakpoint
CREATE INDEX `transfers_destination_location` ON `transfers` (`destination_location_id`);--> statement-breakpoint
CREATE INDEX `transfers_destination` ON `transfers` (`destination_device_id`);--> statement-breakpoint
CREATE INDEX `transfers_pending_delivery` ON `transfers` (`destination_device_id`,`staged_at`,`id`) WHERE "transfers"."staged_at" IS NOT NULL AND "transfers"."delivered_at" IS NULL AND "transfers"."canceled_at" IS NULL;--> statement-breakpoint
CREATE INDEX `upload_sessions_incomplete` ON `upload_sessions` (`expires_at`,`id`) WHERE "upload_sessions"."completed_at" IS NULL AND "upload_sessions"."canceled_at" IS NULL;--> statement-breakpoint
CREATE INDEX `jobs_transfer` ON `jobs` (`transfer_id`);--> statement-breakpoint
CREATE INDEX `jobs_ready` ON `jobs` (`run_at`,`priority`,`id`) WHERE "jobs"."finished_at" IS NULL AND "jobs"."lease_expires_at" IS NULL AND "jobs"."attempt_count" < "jobs"."max_attempts";--> statement-breakpoint
CREATE INDEX `jobs_expired_lease` ON `jobs` (`lease_expires_at`,`id`) WHERE "jobs"."finished_at" IS NULL AND "jobs"."lease_expires_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `file_changes_file` ON `file_changes` (`file_uid`,`received_at`);--> statement-breakpoint
CREATE INDEX `file_changes_version` ON `file_changes` (`version_id`);--> statement-breakpoint
CREATE INDEX `sync_conflicts_change_lookup` ON `sync_conflicts` (`device_id`,`epoch`,`sequence`);--> statement-breakpoint
CREATE INDEX `sync_conflicts_version` ON `sync_conflicts` (`competing_version_id`);--> statement-breakpoint
CREATE INDEX `sync_conflicts_open` ON `sync_conflicts` (`detected_at`,`id`) WHERE "sync_conflicts"."resolved_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `sync_generations_active` ON `sync_generations` (`device_id`) WHERE "sync_generations"."retired_at" IS NULL;--> statement-breakpoint
CREATE INDEX `sync_scans_generation_history` ON `sync_scans` (`device_id`,`epoch`,`started_at`);
--> statement-breakpoint
-- SQLite invariants and FTS5 are maintained explicitly in migration SQL.
CREATE TRIGGER files_parent_insert BEFORE INSERT ON files
WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM files WHERE id = NEW.parent_id AND kind = 'directory'
)
BEGIN
  SELECT RAISE(ABORT, 'file parent must be a directory');
END;
--> statement-breakpoint
CREATE TRIGGER files_hierarchy_update BEFORE UPDATE OF id, uid, parent_id, kind ON files
BEGIN
  SELECT RAISE(ABORT, 'file identity is immutable')
  WHERE OLD.id IS NOT NEW.id OR OLD.uid IS NOT NEW.uid;
  SELECT RAISE(ABORT, 'directory still has children')
  WHERE OLD.kind = 'directory' AND NEW.kind <> 'directory'
    AND EXISTS (SELECT 1 FROM files WHERE parent_id = OLD.id);
  SELECT RAISE(ABORT, 'file parent must be a directory')
  WHERE NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM files WHERE id = NEW.parent_id AND kind = 'directory'
  );
  SELECT RAISE(ABORT, 'file hierarchy cycle')
  WHERE OLD.parent_id IS NOT NEW.parent_id AND EXISTS (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.parent_id
      UNION ALL
      SELECT files.parent_id FROM files JOIN ancestors ON files.id = ancestors.id
      WHERE files.parent_id IS NOT NULL
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  );
END;
--> statement-breakpoint
CREATE TRIGGER file_versions_immutable
BEFORE UPDATE OF id, uid, file_id, version_number, size_bytes, checksum_algorithm, checksum ON file_versions
WHEN OLD.id IS NOT NEW.id OR OLD.uid IS NOT NEW.uid OR OLD.file_id IS NOT NEW.file_id
  OR OLD.version_number IS NOT NEW.version_number OR OLD.size_bytes IS NOT NEW.size_bytes
  OR (OLD.checksum IS NOT NULL AND (
    OLD.checksum_algorithm IS NOT NEW.checksum_algorithm OR OLD.checksum IS NOT NEW.checksum
  ))
BEGIN
  SELECT RAISE(ABORT, 'file version identity and bytes are immutable');
END;
--> statement-breakpoint
CREATE TRIGGER cache_entries_version_bounds_insert BEFORE INSERT ON cache_entries
WHEN NEW.offset_bytes + NEW.size_bytes > (SELECT size_bytes FROM file_versions WHERE id = NEW.version_id)
BEGIN
  SELECT RAISE(ABORT, 'cache range exceeds file version');
END;
--> statement-breakpoint
CREATE TRIGGER cache_entries_version_bounds_update BEFORE UPDATE OF version_id, offset_bytes, size_bytes ON cache_entries
WHEN NEW.offset_bytes + NEW.size_bytes > (SELECT size_bytes FROM file_versions WHERE id = NEW.version_id)
BEGIN
  SELECT RAISE(ABORT, 'cache range exceeds file version');
END;
--> statement-breakpoint
CREATE TRIGGER transfers_destination_insert BEFORE INSERT ON transfers
WHEN NOT EXISTS (
  SELECT 1 FROM storage_locations AS l JOIN storage_volumes AS v ON v.id = l.volume_id
  WHERE l.id = NEW.destination_location_id AND v.device_id = NEW.destination_device_id
)
BEGIN
  SELECT RAISE(ABORT, 'destination location belongs to another device');
END;
--> statement-breakpoint
CREATE TRIGGER transfers_destination_update BEFORE UPDATE OF destination_location_id, destination_device_id ON transfers
WHEN NOT EXISTS (
  SELECT 1 FROM storage_locations AS l JOIN storage_volumes AS v ON v.id = l.volume_id
  WHERE l.id = NEW.destination_location_id AND v.device_id = NEW.destination_device_id
)
BEGIN
  SELECT RAISE(ABORT, 'destination location belongs to another device');
END;
--> statement-breakpoint
CREATE TRIGGER storage_volumes_owner_immutable BEFORE UPDATE OF device_id ON storage_volumes
WHEN OLD.device_id IS NOT NEW.device_id
BEGIN
  SELECT RAISE(ABORT, 'storage volume owner is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER storage_locations_volume_immutable BEFORE UPDATE OF volume_id ON storage_locations
WHEN OLD.volume_id IS NOT NEW.volume_id
BEGIN
  SELECT RAISE(ABORT, 'storage location volume is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER transfers_staging_protect_update BEFORE UPDATE ON transfers
WHEN OLD.staged_at IS NOT NULL AND OLD.delivered_at IS NULL AND OLD.canceled_at IS NULL
  AND (
    OLD.id IS NOT NEW.id OR OLD.staged_at IS NOT NEW.staged_at
    OR OLD.expected_size_bytes IS NOT NEW.expected_size_bytes
    OR OLD.checksum IS NOT NEW.checksum OR OLD.checksum_algorithm IS NOT NEW.checksum_algorithm
    OR OLD.source_device_id IS NOT NEW.source_device_id
    OR OLD.destination_device_id IS NOT NEW.destination_device_id
    OR OLD.destination_location_id IS NOT NEW.destination_location_id
    OR OLD.destination_relative_path IS NOT NEW.destination_relative_path
    OR (OLD.staging_object_key IS NOT NEW.staging_object_key
        AND (NEW.staging_object_key IS NOT NULL OR (NEW.delivered_at IS NULL AND NEW.canceled_at IS NULL)))
  )
BEGIN
  SELECT RAISE(ABORT, 'pending staged delivery is protected');
END;
--> statement-breakpoint
CREATE TRIGGER transfers_terminal_immutable BEFORE UPDATE OF canceled_at, delivered_at ON transfers
WHEN (OLD.canceled_at IS NOT NULL AND OLD.canceled_at IS NOT NEW.canceled_at)
  OR (OLD.delivered_at IS NOT NULL AND OLD.delivered_at IS NOT NEW.delivered_at)
BEGIN
  SELECT RAISE(ABORT, 'terminal transfer cannot be reopened');
END;
--> statement-breakpoint
CREATE TRIGGER transfers_staging_protect_delete BEFORE DELETE ON transfers
WHEN OLD.staged_at IS NOT NULL AND OLD.delivered_at IS NULL AND OLD.canceled_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'pending staged delivery is protected');
END;
--> statement-breakpoint
CREATE TRIGGER file_changes_active_generation BEFORE INSERT ON file_changes
WHEN NOT EXISTS (
  SELECT 1 FROM sync_generations
  WHERE device_id = NEW.device_id AND epoch = NEW.epoch AND retired_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'sync generation is not active');
END;
--> statement-breakpoint
CREATE TRIGGER sync_scans_active_generation BEFORE INSERT ON sync_scans
WHEN NOT EXISTS (
  SELECT 1 FROM sync_generations
  WHERE device_id = NEW.device_id AND epoch = NEW.epoch AND retired_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'sync generation is not active');
END;
--> statement-breakpoint
CREATE TRIGGER sync_generations_monotonic BEFORE UPDATE ON sync_generations
WHEN OLD.device_id IS NOT NEW.device_id OR OLD.epoch IS NOT NEW.epoch
  OR (OLD.retired_at IS NOT NULL AND (
    OLD.retired_at IS NOT NEW.retired_at OR OLD.checkpoint IS NOT NEW.checkpoint
  ))
  OR (OLD.checkpoint IS NOT NULL AND (NEW.checkpoint IS NULL OR NEW.checkpoint < OLD.checkpoint))
BEGIN
  SELECT RAISE(ABORT, 'sync generation cannot rewind or reopen');
END;
--> statement-breakpoint
-- Apply after the Drizzle tables in the same migration transaction as the backfill.
CREATE VIEW file_search_content AS
SELECT id, search_name FROM files WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE VIRTUAL TABLE file_search USING fts5(
  search_name,
  content = 'file_search_content',
  content_rowid = 'id',
  tokenize = 'trigram'
);
--> statement-breakpoint
CREATE TRIGGER files_search_insert AFTER INSERT ON files
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO file_search(rowid, search_name) VALUES (NEW.id, NEW.search_name);
END;
--> statement-breakpoint
CREATE TRIGGER files_search_delete AFTER DELETE ON files
WHEN OLD.deleted_at IS NULL
BEGIN
  INSERT INTO file_search(file_search, rowid, search_name)
  VALUES ('delete', OLD.id, OLD.search_name);
END;
--> statement-breakpoint
CREATE TRIGGER files_search_update AFTER UPDATE OF search_name, deleted_at ON files
WHEN OLD.search_name IS NOT NEW.search_name
  OR (OLD.deleted_at IS NULL) <> (NEW.deleted_at IS NULL)
BEGIN
  INSERT INTO file_search(file_search, rowid, search_name)
    SELECT 'delete', OLD.id, OLD.search_name WHERE OLD.deleted_at IS NULL;
  INSERT INTO file_search(rowid, search_name)
    SELECT NEW.id, NEW.search_name WHERE NEW.deleted_at IS NULL;
END;
--> statement-breakpoint
INSERT INTO file_search(file_search) VALUES ('rebuild');
--> statement-breakpoint
INSERT INTO file_search(file_search, rank) VALUES ('integrity-check', 1);
