-- Complete the retained settings contract before exposing a settings write API.
-- Pending migrations are initialization-only, so this is not a populated-data conversion.
ALTER TABLE public.user_settings
  DROP CONSTRAINT ck_user_settings_header,
  ALTER COLUMN planner_header_type DROP DEFAULT,
  ALTER COLUMN planner_header_type TYPE smallint USING NULL::smallint,
  ALTER COLUMN planner_header_type SET DEFAULT 0,
  ADD CONSTRAINT ck_user_settings_header CHECK (planner_header_type BETWEEN 0 AND 5),
  DROP CONSTRAINT ck_user_settings_event_count,
  ALTER COLUMN max_events_per_day DROP NOT NULL,
  ADD CONSTRAINT ck_user_settings_event_count CHECK (max_events_per_day > 0),
  ALTER COLUMN ai_enabled SET DEFAULT true,
  ALTER COLUMN ai_reasoning_level SET DEFAULT 'low',
  DROP CONSTRAINT ck_user_settings_reasoning,
  ADD CONSTRAINT ck_user_settings_reasoning CHECK (ai_reasoning_level IN ('minimal', 'low', 'medium', 'high')),
  DROP COLUMN font_size,
  ADD COLUMN display_preferences jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT ck_user_settings_display CHECK (jsonb_typeof(display_preferences) = 'object');
