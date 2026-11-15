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
      fn_publish_job_change: {
        Args: {
          target_job_id: string | null;
        };
        Returns: string | null;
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
      fn_removed_history_payment: {
        Args: {
          target_budget: string | null;
          target_transaction: string | null;
        };
        Returns: boolean | null;
      };
      fn_require_budget_recovery_owner: {
        Args: {
          target_budget: string | null;
        };
        Returns: string | null;
      };
      fn_require_mutation_actor: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      fn_resolution_command_input: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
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
      fn_seed_sample_budget: {
        Args: {
          target_budget: string | null;
          language: string | null;
          start_date: string | null;
        };
        Returns: undefined | null;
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
      fn_budget_deletion_read: {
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
      fn_budgets_read: {
        Args: {
          request: DatabaseJson | null;
        };
        Returns: DatabaseJson | null;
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
      fn_provision_first_owner: {
        Args: {
          target_user_id: string | null;
        };
        Returns: string | null;
      };
      fn_resolution_mutate: {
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
      fn_session_bootstrap: {
        Args: Record<string, never>;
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
