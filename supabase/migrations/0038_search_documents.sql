-- Persist portable names, never database-specific regconfig OIDs. These are
-- the stemming languages shipped by the current interface. Other languages
-- retain their text through the simple dictionary and literal partial search.
CREATE FUNCTION eb_private.fn_search_language(input text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog
AS $function$
  SELECT CASE lower(btrim(input))
    WHEN 'en' THEN 'english' WHEN 'en-us' THEN 'english'
    WHEN 'en-gb' THEN 'english' WHEN 'english' THEN 'english'
    WHEN 'es' THEN 'spanish' WHEN 'es-es' THEN 'spanish'
    WHEN 'es-mx' THEN 'spanish' WHEN 'spanish' THEN 'spanish'
    ELSE 'simple' END;
$function$;

CREATE FUNCTION eb_private.fn_search_configuration(input text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog
AS $function$
  SELECT CASE eb_private.fn_search_language(input)
    WHEN 'english' THEN 'pg_catalog.english'
    WHEN 'spanish' THEN 'pg_catalog.spanish'
    ELSE 'pg_catalog.simple' END;
$function$;

CREATE FUNCTION eb_private.fn_search_literal_pattern(input text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog
AS $function$
  SELECT CASE WHEN input IS NULL OR btrim(input)='' THEN NULL ELSE
    '%' || replace(replace(replace(input, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' END;
$function$;

-- Search representations use the authoritative currency precision and exact
-- integer arithmetic. Display formatting remains in the shared currency utility.
CREATE FUNCTION eb_private.fn_search_money(amount public.minor_units, currency text) RETURNS text
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog
AS $function$
  WITH precision AS (
    SELECT minor_digits,power(10::numeric,minor_digits)::bigint AS scale
    FROM public.currencies WHERE code=currency
  ), parts AS (
    SELECT minor_digits,(abs(amount)/scale)::text AS whole,
      CASE WHEN minor_digits=0 THEN NULL ELSE lpad((abs(amount)%scale)::text,minor_digits,'0') END AS fraction
    FROM precision
  )
  SELECT concat_ws(' ',currency,amount::text,abs(amount)::text,
    CASE WHEN amount<0 THEN '-' ELSE '' END || whole || CASE WHEN fraction IS NULL THEN '' ELSE '.' || fraction END,
    whole || CASE WHEN fraction IS NULL THEN '' ELSE '.' || fraction END,whole,fraction)
  FROM parts;
$function$;

ALTER TABLE public.user_themes ADD COLUMN search_text text NOT NULL DEFAULT '';
ALTER TABLE public.icon_sets ADD COLUMN search_text text NOT NULL DEFAULT '';
ALTER TABLE public.receipts ADD COLUMN search_text text NOT NULL DEFAULT '';
ALTER TABLE public.receipt_lines ADD COLUMN search_text text NOT NULL DEFAULT '';
ALTER TABLE public.recipes ADD COLUMN search_text text NOT NULL DEFAULT '';
ALTER TABLE public.recipe_ingredients
  ADD COLUMN search_language text NOT NULL DEFAULT 'english',
  ADD COLUMN search_text text NOT NULL DEFAULT '',
  ADD COLUMN search_vector tsvector;

-- Each row owns its document. Receipt/recipe reads join scoped child documents;
-- child writes never lock or rewrite an aggregate solely to maintain search.
-- Reindex workers update language in bounded batches through this same trigger.
CREATE FUNCTION eb_private.fn_search_document() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog
AS $function$
BEGIN
  NEW.search_language := eb_private.fn_search_language(NEW.search_language);
  CASE TG_TABLE_NAME
    WHEN 'history' THEN
      NEW.search_text := concat_ws(' ',NEW.name,NEW.description,
        NEW.account_snapshot->>'name',NEW.category_snapshot->>'name',
        NEW.category_snapshot->'parent'->>'name',NEW.transfer_snapshot->>'name',
        eb_private.fn_search_money(NEW.amount,(SELECT currency FROM public.budgets WHERE id=NEW.budget_id)),
        to_char(NEW.due_date,'YYYY-MM-DD'),to_char(NEW.pay_on_date,'YYYY-MM-DD'),to_char(NEW.paid_date,'YYYY-MM-DD'),
        CASE NEW.status WHEN 'resolved' THEN 'resolved resuelto' WHEN 'deleted' THEN 'deleted eliminado' END);
    WHEN 'user_themes' THEN
      NEW.search_text := concat_ws(' ',NEW.name,NEW.description,NEW.style_preset);
    WHEN 'icon_sets' THEN
      NEW.search_text := concat_ws(' ',NEW.name,NEW.description,NEW.icon_style);
    WHEN 'receipts' THEN
      NEW.search_text := concat_ws(' ',NEW.merchant_raw,NEW.merchant_normalized,
        NEW.store_address_raw,NEW.store_city,NEW.store_state,NEW.store_postal,NEW.store_country);
    WHEN 'receipt_lines' THEN
      NEW.search_text := concat_ws(' ',NEW.raw_text,NEW.name,NEW.brand,
        NEW.printed_product_code,NEW.category_hint);
    WHEN 'recipes' THEN
      NEW.search_text := concat_ws(' ',NEW.title,NEW.instructions);
    WHEN 'recipe_ingredients' THEN
      NEW.search_text := concat_ws(' ',NEW.name,NEW.raw_input,NEW.brand,NEW.category_hint,NEW.note);
    ELSE RAISE EXCEPTION 'EB_SEARCH_RESOURCE' USING ERRCODE='22023';
  END CASE;
  NEW.search_vector := to_tsvector(eb_private.fn_search_configuration(NEW.search_language)::regconfig,NEW.search_text);
  RETURN NEW;
END $function$;

DO $triggers$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['history','user_themes','icon_sets','receipts','receipt_lines','recipes','recipe_ingredients'] LOOP
    EXECUTE format('CREATE TRIGGER tr_search_document BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION eb_private.fn_search_document()',target);
  END LOOP;
END $triggers$;

CREATE INDEX idx_user_themes_partial ON public.user_themes USING gin(search_text extensions.gin_trgm_ops);
CREATE INDEX idx_icon_sets_partial ON public.icon_sets USING gin(search_text extensions.gin_trgm_ops);
CREATE INDEX idx_receipts_document_partial ON public.receipts USING gin(search_text extensions.gin_trgm_ops);
CREATE INDEX idx_receipt_lines_partial ON public.receipt_lines USING gin(search_text extensions.gin_trgm_ops);
CREATE INDEX idx_recipes_document_partial ON public.recipes USING gin(search_text extensions.gin_trgm_ops);
CREATE INDEX idx_recipe_ingredients_partial ON public.recipe_ingredients USING gin(search_text extensions.gin_trgm_ops);
CREATE INDEX idx_recipe_ingredients_search ON public.recipe_ingredients USING gin(search_vector);

REVOKE ALL ON FUNCTION eb_private.fn_search_language(text),eb_private.fn_search_configuration(text),eb_private.fn_search_literal_pattern(text),eb_private.fn_search_money(public.minor_units,text),eb_private.fn_search_document() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_search_language(text),eb_private.fn_search_configuration(text),eb_private.fn_search_literal_pattern(text),eb_private.fn_search_money(public.minor_units,text),eb_private.fn_search_document() FROM %I',role_name);
  END LOOP;
END $private_privileges$;
