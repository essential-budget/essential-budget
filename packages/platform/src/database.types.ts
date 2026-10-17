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
    };
    Functions: {
      fn_schedule_days: {
        Args: {
          days: (number | null)[] | null;
          maximum: number | null;
        };
        Returns: boolean | null;
      };
      fn_uuid_v7_parts: {
        Args: {
          milliseconds: string | null;
          entropy: string | null;
        };
        Returns: string | null;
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
      };
      instance_members: {
        user_id: string;
        role: string;
        created_at: string;
        version: string;
      };
      invitations: {
        id: string;
        token_digest: string;
        budget_id: string | null;
        budget_role: string | null;
        created_by: string;
        accepted_by: string | null;
        expires_at: string;
        accepted_at: string | null;
        revoked_at: string | null;
        created_at: string;
        version: string;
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
      pending_object_deletions: {
        object_id: string;
        attempts: string;
        last_error_code: string | null;
        next_attempt_at: string;
        created_at: string;
      };
      schedule_positions: {
        budget_id: string;
        schedule_id: string;
        position: string;
        state: string;
        history_id: string;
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
      fn_uuid_v7: {
        Args: Record<string, never>;
        Returns: string | null;
      };
    };
  };
};
