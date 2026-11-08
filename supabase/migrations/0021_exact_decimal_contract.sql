-- Match the shared canonical decimal-string contract before numeric conversion.
CREATE FUNCTION eb_private.fn_json_decimal(input jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE value text;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'EB_INVALID_DECIMAL' USING ERRCODE = '22023'; END IF;
  value := input #>> '{}';
  IF length(value) > 80 OR value !~ '^-?(0|[1-9][0-9]*)([.][0-9]*[1-9])?$' OR value = '-0' THEN
    RAISE EXCEPTION 'EB_INVALID_DECIMAL' USING ERRCODE = '22023';
  END IF;
  RETURN value::numeric;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_json_quantity(input jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE quantity numeric;
BEGIN
  quantity := eb_private.fn_json_decimal(input);
  IF quantity <= 0 OR quantity > 9007199254740991 THEN RAISE EXCEPTION 'EB_INVALID_QUANTITY' USING ERRCODE = '22023'; END IF;
  IF scale(quantity) > 8 THEN RAISE EXCEPTION 'EB_QUANTITY_PRECISION' USING ERRCODE = '22023'; END IF;
  RETURN quantity;
END $function$;

-- A typmod rounds before a domain check. Use unscaled numeric with explicit
-- bounds so ranks produced by the shared sixty-place ordering utility survive.
CREATE DOMAIN public.exact_sort_rank AS numeric
  CONSTRAINT ck_sort_rank_finite CHECK (VALUE > '-Infinity'::numeric AND VALUE < 'Infinity'::numeric)
  CONSTRAINT ck_sort_rank_precision CHECK (length(trim_scale(VALUE)::text) <= 80 AND scale(trim_scale(VALUE)) <= 60);
DO $rank_columns$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['user_budget_sort', 'accounts', 'categories', 'flows', 'shopping_lists',
    'shopping_items', 'recipes', 'recipe_ingredients', 'recipe_images'] LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN sort_order TYPE public.exact_sort_rank USING sort_order::numeric', table_name);
  END LOOP;
END $rank_columns$;
DROP DOMAIN public.sort_rank;
ALTER DOMAIN public.exact_sort_rank RENAME TO sort_rank;

CREATE FUNCTION eb_private.fn_json_sort_rank(input jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE rank numeric;
BEGIN
  rank := eb_private.fn_json_decimal(input);
  IF scale(rank) > 60 THEN RAISE EXCEPTION 'EB_SORT_PRECISION' USING ERRCODE = '22023'; END IF;
  RETURN rank;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_json_decimal(jsonb), eb_private.fn_json_quantity(jsonb), eb_private.fn_json_sort_rank(jsonb) FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_json_decimal(jsonb), eb_private.fn_json_quantity(jsonb), eb_private.fn_json_sort_rank(jsonb) FROM %I', role_name);
  END LOOP;
END $private_privileges$;
