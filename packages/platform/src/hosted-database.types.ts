// Catalog-derived raw SQL contract. Validate and map before exposing application values.
// bigint/numeric are exact text at this boundary; date-only values remain ISO dates.
type DatabaseJson =
  | null
  | boolean
  | number
  | string
  | DatabaseJson[]
  | { [key: string]: DatabaseJson };
export type Database = {
  eb_private: {
    Tables: {
      backup_catalog_objects: {
        id: string;
        generation_id: string;
        position: string;
        state: string;
        plaintext: string | null;
        plaintext_bytes: string;
        plaintext_sha256: string;
        ciphertext_bytes: string | null;
        ciphertext_sha256: string | null;
        created_at: string;
        verified_at: string | null;
      };
      backup_catalog_progress: {
        generation_id: string;
        page_count: string;
        next_position: string | null;
        next_link: DatabaseJson | null;
      };
      backup_downloads: {
        id: string;
        actor_id: string;
        request_id: string;
        budget_id: string;
        generation_id: string;
        held_generation_id: string | null;
        created_at: string;
        expires_at: string;
      };
      backup_image_progress: {
        generation_id: string;
        verified_count: string;
      };
      backup_object_cleanup: {
        generation_id: string;
        object_id: string;
        created_at: string;
        next_run_at: string;
        claim_token: string | null;
        claim_fence: string;
        lease_expires_at: string | null;
        failures: number;
        absence_observed_at: string | null;
      };
      backup_publications: {
        generation_id: string;
        previous_generation_id: string | null;
      };
      backup_retirements: {
        generation_id: string;
        budget_id: string;
        created_at: string;
        completed_at: string | null;
      };
      backup_snapshot_purges: {
        generation_id: string;
        purged_rows: string;
        complete: boolean;
      };
      backup_snapshot_rows: {
        generation_id: string;
        ordinal: string;
        entity: string;
        record_key: DatabaseJson;
        payload: string;
        byte_size: string | null;
      };
      backup_snapshots: {
        generation_id: string;
        job_id: string;
        budget_id: string;
        actor_id: string;
        source_revision: string;
        currency_locked: boolean;
        recovery_material: DatabaseJson;
        row_count: string;
        byte_count: string;
        image_count: string;
        captured_at: string;
        content_version: number;
      };
      backup_upload_parts: {
        id: string;
        generation_id: string;
        position: string;
        descriptor: DatabaseJson;
        state: string;
        created_at: string;
        verified_at: string | null;
      };
      backup_upload_progress: {
        generation_id: string;
        cursor_row: string | null;
        cursor_byte: string | null;
        part_count: string;
        completed_rows: string;
        completed_bytes: string;
      };
      budget_disposals: {
        budget_id: string;
        owner_user_id: string;
        name: string;
        currency: string;
        version: string;
        deleted_at: string;
      };
      budget_guards: {
        budget_id: string;
        lock_revision: string;
        currency_locked: boolean;
      };
      budget_recovery_keys: {
        budget_id: string;
        key_id: string;
        format: string;
        recipient: string;
        encrypted_identity: string;
        identity_sha256: string;
        version: string;
        created_at: string;
      };
      hosted_dispatch: {
        singleton: boolean;
        project_reference: string;
        publishable_key: string;
        vault_id: string;
        cron_job_id: string | null;
        enabled: boolean;
        pending_request_id: string | null;
        pending_since: string | null;
        next_run_at: string;
        failures: number;
        last_outcome: string;
        last_status: number | null;
      };
      identity_state: {
        singleton: boolean;
        instance_id: string;
        local_user_id: string | null;
        first_owner_id: string | null;
        provisioned_at: string | null;
        lock_revision: string;
      };
      installation: {
        singleton: boolean;
        mode: string;
      };
      instance_credential_generations: {
        user_id: string;
        generation: string;
      };
      instance_credential_statements: {
        transaction_id: string;
        user_id: string;
        prior_generation: string;
        changes: number;
        logout_seen: boolean;
      };
      instance_email_configuration_receipts: {
        actor_id: string;
        request_id: string;
        instance_id: string;
        intent: DatabaseJson;
        input_sha256: string;
        version: string;
        committed_at: string;
      };
      instance_email_settings: {
        instance_id: string;
        version: string;
        configuration: DatabaseJson | null;
        vault_id: string | null;
        updated_at: string;
      };
      instance_invitation_emails: {
        actor_id: string;
        request_id: string;
        invitation_id: string;
        instance_id: string;
        intent: DatabaseJson;
        input_sha256: string;
        attempt_token: string;
        attempted_at: string;
        state: string;
        completed_at: string | null;
      };
      instance_invitation_enrollments: {
        request_id: string;
        invitation_id: string;
        instance_id: string;
        user_id: string;
        email: string;
        input_sha256: string;
        created_at: string;
      };
      instance_member_reset_attempts: {
        reset_id: string;
        request_id: string;
        attempt_token: string;
        attempted_at: string;
        state: string;
        completed_at: string | null;
      };
      instance_member_resets: {
        id: string;
        actor_id: string | null;
        request_id: string;
        instance_id: string;
        target_user_id: string;
        intent: DatabaseJson;
        token_digest: string;
        actor_user_version: string | null;
        actor_membership_version: string | null;
        actor_credential_generation: string | null;
        target_credential_generation: string;
        issued_at: string;
        expires_at: string;
        scope_revision: string;
        state: string;
        retired_at: string | null;
        authority_kind: string;
      };
      personal_export_receipts: {
        actor_id: string;
        instance_id: string;
        request_id: string;
        export_id: string;
        input_sha256: string;
        created_at: string;
      };
      personal_export_rows: {
        export_id: string;
        ordinal: string;
        entity: string;
        record_key: DatabaseJson;
        payload: string;
        byte_size: string | null;
      };
      personal_export_sessions: {
        id: string;
        actor_id: string;
        instance_id: string;
        captured_at: string;
        expires_at: string;
        state: string;
        row_count: string;
        byte_count: string;
        image_count: string;
        contents: DatabaseJson;
      };
      personal_secret_authorizations: {
        id: string;
        actor_id: string;
        session_id: string;
        provider: string;
        operation: string;
        expires_at: string;
      };
      personal_secret_bindings: {
        owner_user_id: string;
        provider: string;
        vault_id: string;
        updated_at: string;
      };
      portable_restore_actor_ids: {
        stage_id: string;
        source_actor_id: string;
        destination_id: string;
        source_row: boolean;
      };
      portable_restore_execution: {
        transaction_id: string;
        job_id: string;
        claim_token: string;
        claim_fence: string;
      };
      portable_restore_fragments: {
        stage_id: string;
        entity: string;
        byte_offset: string;
        payload: string;
      };
      portable_restore_historical_ids: {
        stage_id: string;
        entity: string;
        source_id: string;
        destination_id: string;
        live_source: boolean;
      };
      portable_restore_image_cleanup: {
        object_id: string;
        stage_id: string;
        created_at: string;
        next_run_at: string;
        claim_token: string | null;
        claim_fence: string;
        lease_expires_at: string | null;
        failures: number;
        absence_observed_at: string | null;
      };
      portable_restore_images: {
        stage_id: string;
        source_id: string;
        object_id: string;
        metadata: DatabaseJson;
        created_at: string;
        verified_at: string | null;
        attested_metadata: DatabaseJson | null;
      };
      portable_restore_job_requests: {
        job_id: string;
        actor_id: string;
        instance_id: string;
        session_id: string;
        request_id: string;
        target_stage_id: string;
        selected_stage_ids: (string | null)[];
        request: DatabaseJson;
        expires_at: string;
        created_at: string;
      };
      portable_restore_publications: {
        actor_id: string;
        instance_id: string;
        request_id: string;
        target_stage_id: string;
        selected_stage_ids: (string | null)[];
        request: DatabaseJson;
        result: DatabaseJson;
        created_at: string;
      };
      portable_restore_receipts: {
        stage_id: string;
        entity: string;
        byte_offset: string;
        byte_count: number;
        sha256: string;
        result: DatabaseJson;
      };
      portable_restore_rows: {
        stage_id: string;
        entity: string;
        ordinal: string;
        source_key: DatabaseJson;
        payload: DatabaseJson;
        destination_id: string | null;
        projected_payload: DatabaseJson | null;
        projected_key: DatabaseJson | null;
      };
      portable_restore_sessions: {
        id: string;
        actor_id: string;
        instance_id: string;
        request_id: string;
        manifest: DatabaseJson;
        state: string;
        created_at: string;
        expires_at: string;
        mapping_selection: (string | null)[] | null;
        projection_offset: string;
        projection_receipt: DatabaseJson | null;
      };
      portable_restore_streams: {
        stage_id: string;
        entity: string;
        byte_count: string;
        row_count: string;
        pending_bytes: string;
      };
      release_ledger: {
        ordinal: number;
        build_id: string;
        migration_count: number;
        function_fingerprint: string;
        recorded_at: string;
      };
      schema_migrations: {
        id: string;
        ordinal: number;
        scope: string;
        checksum: string;
        applied_at: string;
      };
      search_reindex_targets: {
        scope_kind: string;
        scope_id: string;
        resource: string;
        language: string;
        generation: string;
        job_id: string;
        after_id: string | null;
        completed: boolean;
      };
      upgrade_function_stage: {
        epoch: string;
        stage: DatabaseJson;
      };
      upgrade_lease: {
        singleton: boolean;
        epoch: string;
        holder: string | null;
        acquired_at: string | null;
        expires_at: string | null;
      };
    };
    Functions: {
      fn_account_affected_flows: {
        Args: {
          target_budget: string | null;
          target_account: string | null;
        };
        Returns: (string | null)[];
      };
      fn_account_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_account_delete: {
        Args: {
          request: DatabaseJson | null;
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_account_json: {
        Args: {
          target_budget_id: string | null;
          target_account_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_account_totals: {
        Args: {
          target_budget_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_acquire_upgrade_lease: {
        Args: {
          p_holder: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_add_invitation_block: {
        Args: {
          actor: string | null;
          target: string | null;
          reason: string | null;
          written_at: string | null;
        };
        Returns: boolean | null;
      };
      fn_appearance_color_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_apply_account_deltas: {
        Args: {
          target_budget: string | null;
          changes: DatabaseJson | null;
          actor: string | null;
          written_at: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_apply_occurrence_balance: {
        Args: {
          target_budget: string | null;
          source_account: string | null;
          destination: string | null;
          direction: string | null;
          magnitude_delta: string | null;
          actor: string | null;
          written_at: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_apply_occurrence_save: {
        Args: {
          request: DatabaseJson | null;
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_archive_removed_payments: {
        Args: {
          target_budget: string | null;
          transaction_ids: (string | null)[] | null;
          written_at: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_assert_identity_removal: {
        Args: {
          target_user_id: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_capacity_required: {
        Args: {
          target_budget: string | null;
        };
        Returns: string | null;
      };
      fn_backup_catalog_abandon: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          object_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_catalog_prepare: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_catalog_reply: {
        Args: {
          object_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_catalog_reserve: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          object_id: string | null;
          cipher_bytes: string | null;
          cipher_sha256: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_catalog_verify: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          object_id: string | null;
          actual_bytes: string | null;
          actual_sha256: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_cleanup_allowed: {
        Args: {
          target_generation: string | null;
          target_object: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_cleanup_claim: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_backup_cleanup_finish: {
        Args: {
          target_generation: string | null;
          target_object: string | null;
          token: string | null;
          fence_value: string | null;
          absent: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_discard_allowed: {
        Args: {
          target_generation: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_download_payload: {
        Args: {
          target_download: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_export_context: {
        Args: {
          generation: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_export_page: {
        Args: {
          generation: string | null;
          budget: string | null;
          cursor_value: DatabaseJson | null;
          row_limit: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_generation_json: {
        Args: {
          target_generation: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_image_prepare: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_image_verify: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          position_value: string | null;
          target_object: string | null;
          actual_metadata: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_image_work: {
        Args: {
          generation: string | null;
          position_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_job_allowed: {
        Args: {
          actor: string | null;
          target_budget: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_job_progress: {
        Args: {
          target_job: string | null;
        };
        Returns: string | null;
      };
      fn_backup_job_reconcile: {
        Args: {
          target: string | null;
          token: string | null;
          fence_value: string | null;
          expired: boolean | null;
        };
        Returns: boolean | null;
      };
      fn_backup_page_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: undefined | null;
      };
      fn_backup_publication_authorize: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_publish: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_require_owner: {
        Args: {
          target_budget: string | null;
        };
        Returns: string | null;
      };
      fn_backup_retirement_allowed: {
        Args: {
          target_generation: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_snapshot_capture: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_snapshot_purge: {
        Args: {
          target_generation: string | null;
          row_limit: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_snapshot_purge_allowed: {
        Args: {
          target_generation: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_snapshot_read: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          cursor_row: string | null;
          cursor_byte: string | null;
          limit_bytes: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_snapshot_schema_valid: {
        Args: Record<string, never>;
        Returns: boolean | null;
      };
      fn_backup_unlink_batch: {
        Args: {
          target: string | null;
          limit_value: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_upload_abandon: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          part_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_upload_authorize: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_upload_context: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_upload_descriptor_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_backup_upload_reserve: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_upload_verify: {
        Args: {
          target_job: string | null;
          token: string | null;
          fence_value: string | null;
          part_id: string | null;
          actual_bytes: string | null;
          actual_sha256: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_bank_import_options_valid: {
        Args: {
          value: DatabaseJson | null;
          kind: string | null;
          source_format: string | null;
        };
        Returns: boolean | null;
      };
      fn_budget_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_contents_context: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_disposal_blockers: {
        Args: {
          target_budget: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_disposal_token: {
        Args: {
          target_budget: string | null;
        };
        Returns: string | null;
      };
      fn_budget_json: {
        Args: {
          target_budget_id: string | null;
          actor_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_navigation_json: {
        Args: {
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_occurrence_ids: {
        Args: {
          target: string | null;
          family: string | null;
        };
        Returns: (string | null)[];
      };
      fn_budget_recovery_allowed: {
        Args: {
          target_budget: string | null;
          actor: string | null;
        };
        Returns: boolean | null;
      };
      fn_cancel_disposal_job: {
        Args: {
          target_job: string | null;
        };
        Returns: undefined | null;
      };
      fn_category_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_delete: {
        Args: {
          request: DatabaseJson | null;
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_edit: {
        Args: {
          normalized: DatabaseJson | null;
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_json: {
        Args: {
          target_budget_id: string | null;
          target_category_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_reorder: {
        Args: {
          normalized: DatabaseJson | null;
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_snapshot: {
        Args: {
          target_budget: string | null;
          target_category: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_change_message: {
        Args: {
          kind: string | null;
          target: string | null;
          revision_value: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_chart_account_references: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_chart_preferences_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_current_actor: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_date_only_text: {
        Args: {
          input: string | null;
        };
        Returns: string | null;
      };
      fn_display_preferences_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_dispose_budget_contents: {
        Args: {
          target_budget: string | null;
          review: DatabaseJson | null;
          request_id_value: string | null;
        };
        Returns: undefined | null;
      };
      fn_dispose_budget_job: {
        Args: {
          target_job: string | null;
        };
        Returns: undefined | null;
      };
      fn_file_referenced: {
        Args: {
          target: string | null;
        };
        Returns: boolean | null;
      };
      fn_file_scope_allowed: {
        Args: {
          actor_id: string | null;
          personal_owner: string | null;
          target_budget: string | null;
          writing: boolean | null;
        };
        Returns: boolean | null;
      };
      fn_finalize_instance_credential: {
        Args: {
          target_user: string | null;
        };
        Returns: undefined | null;
      };
      fn_flow_account_replacement_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_category_replacement_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_delete: {
        Args: {
          request: DatabaseJson | null;
          actor: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_json: {
        Args: {
          target_budget_id: string | null;
          target_flow_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_schedule_amount: {
        Args: {
          target_budget: string | null;
          target_flow: string | null;
          review: DatabaseJson | null;
        };
        Returns: undefined | null;
      };
      fn_flow_schedule_input: {
        Args: {
          input: DatabaseJson | null;
          allow_identity: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_schedule_remove: {
        Args: {
          target_budget: string | null;
          target_flow: string | null;
          review: DatabaseJson | null;
          written_at: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_schedule_timing: {
        Args: {
          target_budget: string | null;
          target_flow: string | null;
          review: DatabaseJson | null;
          definitions: DatabaseJson | null;
          written_at: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_grid_layouts_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_history_delete_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_history_json: {
        Args: {
          target_budget_id: string | null;
          target_history_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_history_search_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_history_snapshot_valid: {
        Args: {
          input: DatabaseJson | null;
          kind: string | null;
        };
        Returns: boolean | null;
      };
      fn_hosted_dispatch_configure: {
        Args: {
          reference: string | null;
          publishable: string | null;
          credential: string | null;
        };
        Returns: undefined | null;
      };
      fn_hosted_dispatch_owned: {
        Args: {
          target: string | null;
        };
        Returns: undefined | null;
      };
      fn_hosted_dispatch_runtime: {
        Args: Record<string, never>;
        Returns: undefined | null;
      };
      fn_hosted_dispatch_schedule: {
        Args: {
          activate: boolean | null;
        };
        Returns: undefined | null;
      };
      fn_hosted_dispatch_tick: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_identity_active: {
        Args: {
          target_user_id: string | null;
        };
        Returns: boolean | null;
      };
      fn_image_json: {
        Args: {
          target_object_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_image_metadata_input: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_configuration_authority: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_instance_email_configuration_input: {
        Args: {
          request: DatabaseJson | null;
          with_credentials: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_configuration_receipt: {
        Args: {
          target_actor: string | null;
          target_request: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_text_valid: {
        Args: {
          value: DatabaseJson | null;
          maximum: number | null;
          reject_format: boolean | null;
        };
        Returns: boolean | null;
      };
      fn_instance_invitation_email_intent: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_email_receipt: {
        Args: {
          target_actor: string | null;
          target_request: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_attempt_intent: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_attempt_outcome: {
        Args: {
          target_reset: string | null;
          target_request: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_attempt_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_attempt_refuse: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_attempt_reserve: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_authorized: {
        Args: {
          target_reset: string | null;
          target_generation: string | null;
          checked_at: string | null;
        };
        Returns: boolean | null;
      };
      fn_instance_member_reset_issue_intent: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_issue_receipt: {
        Args: {
          reset_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_owner_recovery_intent: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_owner_recovery_receipt: {
        Args: {
          reset_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_invitation_is_blocked: {
        Args: {
          recipient: string | null;
          inviter: string | null;
        };
        Returns: boolean | null;
      };
      fn_invitation_preferences_changed: {
        Args: {
          actor: string | null;
          request_id: string | null;
        };
        Returns: string | null;
      };
      fn_job_continue: {
        Args: {
          target: string | null;
          token: string | null;
          fence_value: string | null;
          expired: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_json: {
        Args: {
          target_job_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_settle: {
        Args: {
          target_job_id: string | null;
          claim_token: string | null;
          claim_fence: string | null;
          next_state: string | null;
          failure_code: string | null;
          expired: boolean | null;
        };
        Returns: boolean | null;
      };
      fn_job_visible: {
        Args: {
          target_job_id: string | null;
          actor: string | null;
        };
        Returns: boolean | null;
      };
      fn_json_budget_name: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_json_date_valid: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_json_decimal: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_json_integer_valid: {
        Args: {
          input: DatabaseJson | null;
          minimum: string | null;
          maximum: string | null;
        };
        Returns: boolean | null;
      };
      fn_json_minor_units: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_json_object_shape: {
        Args: {
          input: DatabaseJson | null;
          keys: (string | null)[] | null;
        };
        Returns: boolean | null;
      };
      fn_json_quantity: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_json_sort_rank: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_json_uuid_valid: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_last_schedule_position: {
        Args: {
          timing_input: DatabaseJson | null;
          cutoff: string | null;
        };
        Returns: string | null;
      };
      fn_lock_budget: {
        Args: {
          target_budget_id: string | null;
        };
        Returns: string | null;
      };
      fn_lock_identity: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_notification_digest_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_notification_notice_valid: {
        Args: {
          kind: string | null;
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_notification_system_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_occurrence_batch_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_change_json: {
        Args: {
          target_budget: string | null;
          target_change: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_group_mutate: {
        Args: {
          normalized: DatabaseJson | null;
          targets: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_move_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_overrides: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_save_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_onboarding_template: {
        Args: {
          language: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_open_occurrence_context: {
        Args: {
          target_budget: string | null;
          target_flow: string | null;
          target_schedule: string | null;
          target_position: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export_capture: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export_context: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export_device_settings: {
        Args: {
          settings: DatabaseJson | null;
          device: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export_purge: {
        Args: {
          target: string | null;
          expired_only: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export_read: {
        Args: {
          target: string | null;
          cursor_row: string | null;
          cursor_byte: string | null;
          limit_bytes: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export_require: {
        Args: {
          target: string | null;
        };
        Returns: string | null;
      };
      fn_personal_export_rows: {
        Args: {
          target_user: string | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_personal_export_source: {
        Args: {
          device: DatabaseJson | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_personal_secret_status: {
        Args: {
          actor: string | null;
          selected_provider: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_planner_account_references: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_planner_preferences_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_portable_reference_profile: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_actor: {
        Args: {
          target: string | null;
        };
        Returns: string | null;
      };
      fn_portable_restore_actor_key: {
        Args: {
          target: string | null;
          source: string | null;
        };
        Returns: string | null;
      };
      fn_portable_restore_actor_map: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_append: {
        Args: {
          target: string | null;
          kind: string | null;
          at_byte: string | null;
          encoded: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_begin: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_budget_stage: {
        Args: {
          target: string | null;
          source_budget: string | null;
        };
        Returns: string | null;
      };
      fn_portable_restore_device_preferences: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_history_key: {
        Args: {
          target: string | null;
          kind: string | null;
          source: string | null;
        };
        Returns: string | null;
      };
      fn_portable_restore_history_map: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_image_cleanup_allowed: {
        Args: {
          target: string | null;
        };
        Returns: boolean | null;
      };
      fn_portable_restore_image_cleanup_claim: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_image_cleanup_finish: {
        Args: {
          target: string | null;
          token: string | null;
          fence_value: string | null;
          absent: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_image_context: {
        Args: {
          target: string | null;
          source: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_image_reserve: {
        Args: {
          target: string | null;
          source: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_image_verify: {
        Args: {
          target: string | null;
          source: string | null;
          actual: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_images_complete: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_key: {
        Args: {
          target: string | null;
          kind: string | null;
          original_key: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_manifest_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_portable_restore_map: {
        Args: {
          target: string | null;
          selected: (string | null)[] | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_materialize_graph: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_native_rows: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_notification_digest: {
        Args: {
          target: string | null;
          value: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_notification_notice: {
        Args: {
          target: string | null;
          kind: string | null;
          source_budget: string | null;
          value: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_preferences: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_project_budget_row: {
        Args: {
          target: string | null;
          kind: string | null;
          original_key: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_project_budget_step: {
        Args: {
          target: string | null;
          expected_offset: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_project_personal_row: {
        Args: {
          target: string | null;
          kind: string | null;
          original_key: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_project_row: {
        Args: {
          target: string | null;
          kind: string | null;
          original_key: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_project_step: {
        Args: {
          target: string | null;
          expected_offset: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_projected_budget_rows: {
        Args: {
          target: string | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_portable_restore_projected_rows: {
        Args: {
          target: string | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_portable_restore_publish: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_purge: {
        Args: {
          target: string | null;
          expired_only: boolean | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_require: {
        Args: {
          target: string | null;
        };
        Returns: string | null;
      };
      fn_portable_restore_require_preferences: {
        Args: {
          target: string | null;
          decision: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_rows_finish: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_selection: {
        Args: {
          target: string | null;
        };
        Returns: (string | null)[] | null;
      };
      fn_portable_restore_trial_order: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_validate: {
        Args: {
          target: string | null;
          selected: (string | null)[] | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_validate_financial: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_validate_projected_budget: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_validate_projected_selection: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_row_profile: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_portable_row_profile_version: {
        Args: {
          content_version: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_row_validate: {
        Args: {
          entity: string | null;
          scope: string | null;
          input: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_row_validate_version: {
        Args: {
          entity: string | null;
          scope: string | null;
          input: string | null;
          content_version: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_scalar_valid: {
        Args: {
          kind: string | null;
          input: string | null;
          depth: number | null;
        };
        Returns: boolean | null;
      };
      fn_provider_preferences_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_publish_job_change: {
        Args: {
          target_job_id: string | null;
        };
        Returns: string | null;
      };
      fn_receipt_proposal_basis_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_receipt_proposal_references: {
        Args: {
          value: DatabaseJson | null;
          schema_version: string | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_receipt_proposal_valid: {
        Args: {
          value: DatabaseJson | null;
          schema_version: string | null;
        };
        Returns: boolean | null;
      };
      fn_record_budget_change: {
        Args: {
          target_budget_id: string | null;
          target_version: string | null;
          operation: string | null;
          request_id: string | null;
          audience: (string | null)[] | null;
        };
        Returns: string | null;
      };
      fn_record_budget_disposal: {
        Args: {
          target_budget: string | null;
        };
        Returns: undefined | null;
      };
      fn_record_budget_entity_change: {
        Args: {
          target_budget_id: string | null;
          entity_kind: string | null;
          entity_id: string | null;
          entity_version: string | null;
          operation: string | null;
          request_id: string | null;
        };
        Returns: string | null;
      };
      fn_record_budget_entity_changes: {
        Args: {
          target_budget: string | null;
          changes: DatabaseJson | null;
          request_id: string | null;
        };
        Returns: string | null;
      };
      fn_recovery_identity_valid: {
        Args: {
          value: string | null;
        };
        Returns: boolean | null;
      };
      fn_recovery_key_json: {
        Args: {
          target: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_registered_job_preflight: {
        Args: {
          target_job: string | null;
        };
        Returns: string | null;
      };
      fn_release_upgrade_lease: {
        Args: {
          p_holder: string | null;
          p_epoch: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_removed_history_payment: {
        Args: {
          target_budget: string | null;
          target_transaction: string | null;
        };
        Returns: boolean | null;
      };
      fn_renew_upgrade_lease: {
        Args: {
          p_holder: string | null;
          p_epoch: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_require_budget_recovery_owner: {
        Args: {
          target_budget: string | null;
        };
        Returns: string | null;
      };
      fn_require_instance_invitation: {
        Args: {
          target: string | null;
          token_digest_value: string | null;
        };
        Returns: undefined | null;
      };
      fn_require_instance_member_reset_original: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_require_mutation_actor: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_require_restore_actor: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_require_upgrade_lease: {
        Args: {
          p_holder: string | null;
          p_epoch: string | null;
        };
        Returns: string | null;
      };
      fn_resolution_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_image_attestation_context: {
        Args: {
          target_object: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_job_actor: {
        Args: {
          target_job: string | null;
        };
        Returns: string | null;
      };
      fn_restore_job_tick: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_saved_view_account_references: {
        Args: {
          value: DatabaseJson | null;
          kind: string | null;
        };
        Returns: (DatabaseJson | null)[];
      };
      fn_schedule_days: {
        Args: {
          days: (number | null)[] | null;
          maximum: number | null;
        };
        Returns: boolean | null;
      };
      fn_schedule_definition: {
        Args: {
          target_budget_id: string | null;
          target_schedule_id: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_schedule_has_dependencies: {
        Args: {
          target_budget_id: string | null;
          target_schedule_id: string | null;
        };
        Returns: boolean | null;
      };
      fn_schedule_occurrence_date: {
        Args: {
          input: DatabaseJson | null;
          occurrence_position: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_schedule_timing_change: {
        Args: {
          old_input: DatabaseJson | null;
          new_input: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_schedule_timing_input: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_search_configuration: {
        Args: {
          input: string | null;
        };
        Returns: string | null;
      };
      fn_search_language: {
        Args: {
          input: string | null;
        };
        Returns: string | null;
      };
      fn_search_literal_pattern: {
        Args: {
          input: string | null;
        };
        Returns: string | null;
      };
      fn_search_money: {
        Args: {
          amount: string | null;
          currency: string | null;
        };
        Returns: string | null;
      };
      fn_search_reindex_batch: {
        Args: {
          target_job_id: string | null;
          claim_token: string | null;
          claim_fence: string | null;
          batch_size: number | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_search_reindex_request: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_search_scope_allowed: {
        Args: {
          actor: string | null;
          scope_kind: string | null;
          scope_id: string | null;
          resource: string | null;
        };
        Returns: boolean | null;
      };
      fn_secret_logging_safe: {
        Args: Record<string, never>;
        Returns: boolean | null;
      };
      fn_secret_provider: {
        Args: {
          input: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_seed_sample_budget: {
        Args: {
          target_budget: string | null;
          language: string | null;
          start_date: string | null;
        };
        Returns: undefined | null;
      };
      fn_shopping_closeout_snapshot_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_take_secret_authorization: {
        Args: {
          input: DatabaseJson | null;
          action: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_theme_data_valid: {
        Args: {
          value: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_transaction_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_transaction_json: {
        Args: {
          target_budget: string | null;
          target_transaction: string | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_uuid_v7_parts: {
        Args: {
          milliseconds: string | null;
          entropy: string | null;
        };
        Returns: string | null;
      };
      fn_valid_gtin14: {
        Args: {
          value: string | null;
        };
        Returns: boolean | null;
      };
    };
  };
  public: {
    Tables: {
      access_audit: {
        id: string;
        budget_id: string | null;
        actor_id: string | null;
        subject_id: string | null;
        action: string;
        previous_role: string | null;
        next_role: string | null;
        created_at: string;
        actor_attribution_id: string | null;
        subject_attribution_id: string | null;
      };
      accounts: {
        id: string;
        budget_id: string;
        name: string;
        description: string | null;
        balance: string;
        type: string;
        icon_name: string | null;
        sort_order: string;
        bank_account_id: string | null;
        last_modified_by: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        last_modified_by_attribution_id: string | null;
      };
      asset_revisions: {
        owner_user_id: string;
        kind: string;
        asset_id: string | null;
        revision: string;
        updated_at: string;
      };
      backup_current: {
        scope: string;
        scope_id: string;
        generation_id: string;
      };
      backup_generations: {
        id: string;
        owner_user_id: string;
        budget_id: string | null;
        scope: string;
        scope_id: string | null;
        parent_id: string | null;
        kind: string;
        state: string;
        format_version: string;
        schema_checksum: string;
        key_fingerprint: string;
        manifest_object_id: string | null;
        manifest_owner_user_id: string | null;
        manifest_sha256: string | null;
        verified_at: string | null;
        published_at: string | null;
        created_at: string;
        version: string;
      };
      bank_accounts: {
        id: string;
        budget_id: string;
        connection_id: string;
        external_id: string;
        name: string;
        currency: string;
        balance: string | null;
        available_balance: string | null;
        balance_at: string | null;
        hidden: boolean;
        created_at: string;
        updated_at: string;
        version: string;
      };
      bank_connections: {
        id: string;
        budget_id: string;
        owner_user_id: string | null;
        provider: string;
        secret_ref: string | null;
        state: string;
        protocol_version: string | null;
        institution_name: string | null;
        institution_domain: string | null;
        last_error_code: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      bank_sync_checkpoints: {
        connection_id: string;
        budget_id: string;
        synced_through: string | null;
        last_success_at: string | null;
        last_attempt_at: string | null;
        next_attempt_at: string | null;
        source_revision: string | null;
        version: string;
      };
      bank_transactions: {
        id: string;
        budget_id: string;
        bank_account_id: string | null;
        account_id: string | null;
        batch_id: string | null;
        source_identity_id: string;
        source_kind: string;
        source_revision: string | null;
        pending_source_key: string | null;
        posted_date: string;
        occurred_at: string | null;
        description: string;
        amount: string;
        currency: string;
        pending: boolean;
        payee_name: string | null;
        merchant_name: string | null;
        merchant_id: string | null;
        reference: string | null;
        balance_evidence: string | null;
        matched_transaction_id: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      budget_access: {
        budget_id: string;
        user_id: string;
        role: string;
        created_at: string;
        version: string;
      };
      budget_attributions: {
        id: string;
        budget_id: string;
        source_budget_id: string;
        source_actor_id: string;
      };
      budgets: {
        id: string;
        name: string;
        currency: string;
        receipts_first: boolean;
        share_details_visible_to_all: boolean;
        is_ai_generated: boolean;
        theme_id: string | null;
        icon_set_id: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        sharing_mode: string;
      };
      categories: {
        id: string;
        budget_id: string;
        parent_id: string | null;
        type: string;
        name: string;
        description: string | null;
        icon_name: string | null;
        sort_order: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      change_delivery: {
        scope_kind: string;
        scope_id: string;
        revision: string;
        attempts: string;
        next_attempt_at: string;
        delivered_at: string | null;
        last_error_code: string | null;
        claim_token: string | null;
        claim_fence: string;
        lease_expires_at: string | null;
      };
      currencies: {
        code: string;
        minor_digits: number;
      };
      file_objects: {
        id: string;
        owner_user_id: string | null;
        budget_id: string | null;
        kind: string;
        state: string;
        mime_type: string;
        sha256: string;
        byte_size: string;
        width: number | null;
        height: number | null;
        confirmed_at: string | null;
        created_at: string;
      };
      flows: {
        id: string;
        budget_id: string;
        account_id: string;
        category_id: string;
        transfer_to_account_id: string | null;
        name: string;
        description: string | null;
        bank_description: string | null;
        auto_pay: boolean;
        show_progress: boolean;
        spans_period: boolean;
        sort_order: string;
        created_at: string;
        updated_at: string;
        version: string;
        category_type: string;
      };
      history: {
        id: string;
        budget_id: string;
        flow_id: string | null;
        schedule_id: string;
        live_schedule_id: string | null;
        position: string;
        status: string;
        due_date: string;
        pay_on_date: string;
        paid_date: string | null;
        name: string;
        description: string | null;
        amount: string;
        budgeted_amount: string | null;
        account_id: string | null;
        category_id: string | null;
        transfer_to_account_id: string | null;
        account_snapshot: DatabaseJson;
        category_snapshot: DatabaseJson;
        transfer_snapshot: DatabaseJson | null;
        schedule_snapshot: DatabaseJson;
        change_id: string | null;
        track_actuals: boolean;
        search_text: string;
        search_language: string;
        search_vector: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      icon_set_items: {
        id: string;
        owner_user_id: string;
        icon_set_id: string;
        key: string;
        name: string;
        description: string;
        object_id: string | null;
        status: string;
        error_code: string | null;
        category: string | null;
        tags: (string | null)[];
        expanded_description: string | null;
        corner_smoothing: number | null;
        generated_at: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      icon_sets: {
        id: string;
        owner_user_id: string;
        name: string;
        description: string | null;
        icon_style: string | null;
        line_thickness: string;
        corner_smoothing: number;
        use_defaults: boolean;
        search_language: string;
        search_vector: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        search_text: string;
      };
      import_batches: {
        id: string;
        budget_id: string;
        account_id: string | null;
        source_account_key: string;
        source_kind: string;
        source_format: string | null;
        file_sha256: string | null;
        currency: string;
        options: DatabaseJson;
        state: string;
        row_count: string;
        error_count: string;
        committed_count: string;
        requested_by: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        requested_by_attribution_id: string | null;
      };
      instance_members: {
        user_id: string;
        role: string;
        created_at: string;
        version: string;
      };
      invitation_blocks: {
        id: string;
        owner_user_id: string;
        blocked_user_id: string;
        reason: string | null;
        created_at: string;
        version: string;
      };
      invitations: {
        id: string;
        token_digest: string | null;
        budget_id: string | null;
        budget_role: string | null;
        created_by: string;
        accepted_by: string | null;
        expires_at: string | null;
        accepted_at: string | null;
        revoked_at: string | null;
        created_at: string;
        version: string;
        recipient_id: string | null;
        recipient_email: string | null;
        declined_at: string | null;
        invitation_kind: string;
      };
      job_attempts: {
        job_id: string;
        attempt: string;
        fence: string;
        outcome: string;
        external_operation_key: string | null;
        provider_receipt_sha256: string | null;
        error_code: string | null;
        started_at: string;
        finished_at: string | null;
        progress_at_start: string;
      };
      job_schedules: {
        id: string;
        actor_id: string;
        scope_kind: string;
        scope_id: string;
        job_kind: string;
        key: string;
        parameters: DatabaseJson;
        cadence: string;
        interval_seconds: string | null;
        hour: number | null;
        weekday: number | null;
        timezone: string;
        missed_policy: string;
        enabled: boolean;
        next_run_at: string;
        last_run_at: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      jobs: {
        id: string;
        actor_id: string;
        scope_kind: string;
        scope_id: string;
        kind: string;
        idempotency_key: string;
        input_revision: string;
        parameters: DatabaseJson;
        state: string;
        priority: number;
        next_run_at: string;
        attempts: string;
        max_attempts: string;
        fence: string;
        lease_token: string | null;
        lease_expires_at: string | null;
        heartbeat_at: string | null;
        progress_done: string;
        progress_total: string | null;
        error_code: string | null;
        cancel_requested_at: string | null;
        finished_at: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      merchant_aliases: {
        id: string;
        budget_id: string;
        receipt_merchant: string;
        bank_descriptor: string;
        confirmed_count: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      mutation_receipts: {
        actor_id: string;
        request_id: string;
        scope_kind: string;
        scope_id: string;
        command: string;
        input_sha256: string;
        result: DatabaseJson;
        committed_revision: string;
        created_at: string;
      };
      notification_dedup: {
        recipient_id: string;
        kind: string;
        key: string;
        notification_id: string | null;
        last_notified_at: string;
      };
      notification_deliveries: {
        id: string;
        recipient_id: string;
        notification_id: string;
        channel: string;
        target_key: string;
        push_subscription_id: string | null;
        job_id: string | null;
        state: string;
        sent_at: string | null;
        error_code: string | null;
        created_at: string;
        updated_at: string;
      };
      notification_kind_preferences: {
        user_id: string;
        kind: string;
        enabled: boolean;
      };
      notification_preferences: {
        user_id: string;
        push_enabled: boolean;
        delivery_hour: number;
        timezone: string;
        digest_frequency: string;
        digest_weekday: number;
        include_past_due: boolean;
        updated_at: string;
        version: string;
      };
      notifications: {
        id: string;
        recipient_id: string;
        kind: string;
        budget_id: string | null;
        invitation_id: string | null;
        parameters: DatabaseJson;
        read_at: string | null;
        actioned_at: string | null;
        response: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        historical_budget_id: string | null;
        historical_invitation_id: string | null;
      };
      object_pins: {
        id: string;
        object_id: string;
        kind: string;
        generation_id: string | null;
        download_id: string | null;
        job_id: string | null;
        expires_at: string | null;
        created_at: string;
      };
      occurrence_changes: {
        id: string;
        budget_id: string;
        flow_id: string;
        schedule_id: string;
        position: string;
        patch: DatabaseJson;
        created_at: string;
        updated_at: string;
        version: string;
      };
      package_reads: {
        id: string;
        actor_id: string | null;
        budget_id: string;
        photo_sha256: string;
        name: string | null;
        size_quantity: string | null;
        size_unit: string | null;
        pack_count: string | null;
        provider_model: string;
        created_at: string;
        actor_attribution_id: string | null;
      };
      pending_object_deletions: {
        object_id: string;
        attempts: string;
        last_error_code: string | null;
        next_attempt_at: string;
        created_at: string;
        claim_id: string | null;
        lease_expires_at: string | null;
      };
      product_mappings: {
        id: string;
        budget_id: string;
        product_key: string;
        taxonomy_version: string;
        flow_id: string;
        source: string;
        created_by: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        created_by_attribution_id: string | null;
      };
      product_names: {
        id: string;
        owner_user_id: string | null;
        budget_id: string | null;
        gtin: string | null;
        merchant_key: string | null;
        abbreviation: string | null;
        name: string;
        provenance: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      product_pairings: {
        id: string;
        owner_user_id: string | null;
        budget_id: string | null;
        merchant_key: string;
        abbreviation: string;
        gtin: string;
        provenance: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      product_records: {
        id: string;
        owner_user_id: string | null;
        budget_id: string | null;
        gtin: string;
        gtin_provenance: string;
        name: string | null;
        name_provenance: string | null;
        size_quantity: string | null;
        size_unit: string | null;
        pack_count: string | null;
        size_provenance: string | null;
        photo_id: string | null;
        photo_provenance: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      push_subscriptions: {
        id: string;
        owner_user_id: string;
        endpoint_sha256: string;
        secret_ref: string;
        enabled: boolean;
        expires_at: string | null;
        last_success_at: string | null;
        last_error_code: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
      receipt_batches: {
        id: string;
        budget_id: string;
        requested_by: string | null;
        state: string;
        created_at: string;
        updated_at: string;
        version: string;
        requested_by_attribution_id: string | null;
      };
      receipt_images: {
        receipt_id: string;
        budget_id: string;
        object_id: string;
        position: string;
      };
      receipt_lines: {
        id: string;
        budget_id: string;
        receipt_id: string;
        line_number: string;
        raw_text: string;
        name: string | null;
        brand: string | null;
        product_key: string | null;
        taxonomy_version: string;
        printed_product_code: string | null;
        quantity: string | null;
        unit: string | null;
        unit_price: string | null;
        total_price: string;
        discount: boolean;
        taxable: boolean | null;
        tax_deductible: boolean;
        category_hint: string | null;
        size_provenance: string;
        search_language: string;
        search_vector: string | null;
        created_at: string;
        search_text: string;
      };
      receipt_match_dismissals: {
        receipt_id: string;
        budget_id: string;
        source_identity_id: string;
        created_at: string;
      };
      receipt_posting_lines: {
        posting_id: string;
        budget_id: string;
        receipt_id: string;
        line_id: string;
        amount: string;
      };
      receipt_postings: {
        id: string;
        budget_id: string;
        receipt_id: string;
        flow_id: string | null;
        schedule_id: string | null;
        live_schedule_id: string | null;
        position: string | null;
        transaction_id: string | null;
        amount: string;
        state: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      receipt_sync_proposals: {
        id: string;
        budget_id: string;
        requested_by: string | null;
        input_revision: string;
        input_sha256: string;
        schema_version: string;
        taxonomy_version: string;
        currency: string;
        provider_model: string;
        proposal: DatabaseJson;
        expires_at: string;
        created_at: string;
        requested_by_attribution_id: string | null;
      };
      receipt_sync_rules: {
        id: string;
        budget_id: string;
        kind: string;
        rule_key: string;
        taxonomy_version: string;
        flow_id: string | null;
        source: string;
        created_by: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        created_by_attribution_id: string | null;
      };
      receipts: {
        id: string;
        budget_id: string;
        date: string | null;
        merchant_raw: string | null;
        merchant_normalized: string | null;
        store_address_raw: string | null;
        store_city: string | null;
        store_state: string | null;
        store_postal: string | null;
        store_country: string | null;
        currency: string;
        subtotal: string | null;
        tax: string | null;
        tip: string | null;
        total: string | null;
        parse_status: string;
        parse_error_code: string | null;
        reviewed: boolean;
        corrected: boolean;
        taxability_basis: string;
        thumbnail_id: string | null;
        source_document_id: string | null;
        source: string;
        batch_id: string | null;
        duplicate_of_id: string | null;
        adjusts_receipt_id: string | null;
        fingerprint: string | null;
        image_phash: string | null;
        provider_model: string | null;
        confidence: string | null;
        schedule_id: string | null;
        live_schedule_id: string | null;
        position: string | null;
        history_id: string | null;
        association_kind: string | null;
        matched_bank_transaction_id: string | null;
        paid_from_account_id: string | null;
        created_by: string | null;
        search_language: string;
        search_vector: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        search_text: string;
        created_by_attribution_id: string | null;
      };
      recipe_images: {
        id: string;
        budget_id: string;
        recipe_id: string;
        object_id: string;
        sort_order: string;
        is_primary: boolean;
        created_by: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        created_by_attribution_id: string | null;
      };
      recipe_ingredients: {
        id: string;
        budget_id: string;
        recipe_id: string;
        name: string;
        raw_input: string | null;
        product_key: string | null;
        taxonomy_version: string;
        brand: string | null;
        quantity: string | null;
        unit: string | null;
        category_hint: string | null;
        note: string | null;
        sort_order: string;
        created_at: string;
        search_language: string;
        search_text: string;
        search_vector: string | null;
      };
      recipes: {
        id: string;
        budget_id: string;
        title: string;
        instructions: string | null;
        servings: string | null;
        prep_minutes: string | null;
        cook_minutes: string | null;
        source_url: string | null;
        created_by: string | null;
        archived: boolean;
        sort_order: string;
        search_language: string;
        search_vector: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        search_text: string;
        created_by_attribution_id: string | null;
      };
      schedule_positions: {
        budget_id: string;
        schedule_id: string;
        position: string;
        state: string;
        history_id: string | null;
      };
      schedules: {
        id: string;
        budget_id: string;
        flow_id: string;
        amount: string;
        kind: string;
        interval_every: number | null;
        one_time_date: string | null;
        start_date: string | null;
        end_date: string | null;
        weekdays: (number | null)[];
        month_days: (number | null)[];
        starting_position: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      scope_changes: {
        scope_kind: string;
        scope_id: string;
        revision: string;
        ordinal: string;
        entity_kind: string;
        entity_id: string;
        entity_version: string;
        operation: string;
        request_id: string | null;
        created_at: string;
      };
      scope_revisions: {
        kind: string;
        id: string;
        revision: string;
        minimum_retained_revision: string;
        updated_at: string;
      };
      shopping_items: {
        id: string;
        budget_id: string;
        list_id: string;
        name: string;
        raw_input: string | null;
        product_key: string | null;
        taxonomy_version: string;
        brand: string | null;
        quantity: string | null;
        unit: string | null;
        category_hint: string | null;
        note: string | null;
        checked: boolean;
        checked_by: string | null;
        checked_at: string | null;
        added_by: string | null;
        assigned_to: string | null;
        manual_unit_price: string | null;
        closed_out_receipt_id: string | null;
        actual_unit_price: string | null;
        planned_unit_price: string | null;
        closeout_snapshot: DatabaseJson | null;
        sort_order: string;
        created_at: string;
        updated_at: string;
        version: string;
        checked_by_attribution_id: string | null;
        added_by_attribution_id: string | null;
        assigned_to_attribution_id: string | null;
      };
      shopping_lists: {
        id: string;
        budget_id: string;
        name: string;
        archived: boolean;
        sort_order: string;
        created_by: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        created_by_attribution_id: string | null;
      };
      source_identities: {
        id: string;
        budget_id: string;
        account_id: string | null;
        source: string;
        source_key: string;
        transaction_id: string | null;
        imported_at: string;
        source_account_key: string;
        hash_version: number;
        canonical_content: DatabaseJson;
      };
      transactions: {
        id: string;
        budget_id: string;
        flow_id: string | null;
        schedule_id: string;
        live_schedule_id: string | null;
        position: string;
        date: string;
        amount: string;
        description: string | null;
        source: string;
        source_identity: string | null;
        receipt_id: string | null;
        history_id: string | null;
        balance_state: string;
        created_at: string;
        updated_at: string;
        version: string;
      };
      upload_staging: {
        object_id: string;
        actor_id: string;
        expires_at: string;
        created_at: string;
        request_id: string;
        verified_at: string | null;
      };
      user_budget_sort: {
        user_id: string;
        budget_id: string;
        sort_order: string;
        version: string;
      };
      user_icon_overrides: {
        id: string;
        owner_user_id: string;
        icon_set_id: string;
        base_icon_id: string | null;
        key: string;
        name: string | null;
        description: string | null;
        object_id: string | null;
        is_hidden: boolean;
        is_addition: boolean;
        category: string | null;
        tags: (string | null)[];
        created_at: string;
        updated_at: string;
        version: string;
      };
      user_settings: {
        user_id: string;
        interface_language: string;
        format_locale: string;
        timezone: string;
        appearance: string;
        search_language: string;
        last_selected_budget_id: string | null;
        date_format: string;
        single_tap_edit: boolean;
        theme_id: string | null;
        icon_set_id: string | null;
        planner_preferences: DatabaseJson;
        chart_preferences: DatabaseJson;
        provider_preferences: DatabaseJson;
        planner_header_type: number;
        max_events_per_day: number | null;
        ai_enabled: boolean;
        ai_reasoning_level: string;
        welcome_complete: boolean;
        updated_at: string;
        version: string;
        display_preferences: DatabaseJson;
      };
      user_themes: {
        id: string;
        owner_user_id: string;
        name: string;
        description: string | null;
        theme_data: DatabaseJson;
        prompts: DatabaseJson | null;
        style_preset: string | null;
        is_ai_generated: boolean;
        search_language: string;
        search_vector: string | null;
        created_at: string;
        updated_at: string;
        version: string;
        search_text: string;
      };
      users: {
        id: string;
        email: string | null;
        disabled_at: string | null;
        created_at: string;
        updated_at: string;
        version: string;
      };
    };
    Functions: {
      fn_account_deletion_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_account_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_accounts_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_create: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_discard: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_download: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_download_expire: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_download_metadata: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_housekeeping: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_image_read_allowed: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_backup_job: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_jobs: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_list: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_maintenance: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_object_cleanup: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_object_read_allowed: {
        Args: {
          object_name: string | null;
        };
        Returns: boolean | null;
      };
      fn_backup_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_retire: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_backup_worker: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_deletion_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_invitation_bind: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_invitation_cancel: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_invitation_issue: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_invitation_respond: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_invitation_role_set: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_member_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_members_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_navigation_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_navigation_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_occurrences_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_ownership_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_sharing_invitations_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budget_sharing_mode_set: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_budgets_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_can_receive_changes: {
        Args: {
          topic: string | null;
        };
        Returns: boolean | null;
      };
      fn_categories_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_deletion_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_category_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_change_delivery_claim: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_change_delivery_finish: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_changes_prune: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_changes_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_account_replace: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_category_replace: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_deletion_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flow_schedule_overview_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_flows_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_history_delete: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_history_search_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_history_transactions_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_home_dashboard_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_image_cleanup_claim: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_image_cleanup_finish: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_image_cleanup_reconcile: {
        Args: Record<string, never>;
        Returns: number | null;
      };
      fn_image_cleanup_retry: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_image_confirm: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_image_pin: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_image_prepare: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_image_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_image_retire: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_image_upload_allowed: {
        Args: {
          object_name: string | null;
        };
        Returns: boolean | null;
      };
      fn_image_verify: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_initialize_local_identity: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_instance_admission_identity: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_configuration_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_configuration_set: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_configuration_status: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_email_configuration_use: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_admit: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_email_finish: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_email_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_email_reserve: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_enroll: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitation_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_invitations_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_lookup: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_issue: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_issue_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_refuse: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_member_reset_reserve: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_owner_recovery_issue: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_owner_recovery_lookup: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_instance_owner_recovery_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_invitation_block_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_invitation_blocks_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_cancel: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_claim: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_run: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_job_yield: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_notifications_mark_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_notifications_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_batch: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_move: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_occurrence_save: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_onboarding_complete: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_pending_budget_invitations_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_export: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_secret_authorize: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_secret_prune: {
        Args: Record<string, never>;
        Returns: number | null;
      };
      fn_personal_secret_remove: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_secret_status: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_secret_store: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_personal_secret_use: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: string | null;
      };
      fn_portable_restore_housekeeping: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_portable_restore_image_cleanup: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_provision_first_owner: {
        Args: {
          target_user_id: string | null;
        };
        Returns: string | null;
      };
      fn_recovery_key_enroll: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_recovery_key_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_recovery_key_rotate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_resolution_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_admission: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_commit: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_image_attest: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: boolean | null;
      };
      fn_restore_image_confirm: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_image_prepare: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_result: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_restore_stage: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_retained_budgets_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_schedule_deletion_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_schedule_timing_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_search_reindex: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_secret_service_ready: {
        Args: Record<string, never>;
        Returns: boolean | null;
      };
      fn_session_bootstrap: {
        Args: Record<string, never>;
        Returns: DatabaseJson | null;
      };
      fn_timezone_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_transaction_mutate: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
      };
      fn_uuid_v7: {
        Args: Record<string, never>;
        Returns: string | null;
      };
    };
  };
};
