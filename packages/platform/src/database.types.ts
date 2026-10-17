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
      user_budget_sort: {
        user_id: string;
        budget_id: string;
        sort_order: string;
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
        font_size: string;
        single_tap_edit: boolean;
        theme_id: string | null;
        icon_set_id: string | null;
        planner_preferences: DatabaseJson;
        chart_preferences: DatabaseJson;
        provider_preferences: DatabaseJson;
        planner_header_type: string;
        max_events_per_day: number;
        ai_enabled: boolean;
        ai_reasoning_level: string;
        welcome_complete: boolean;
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
