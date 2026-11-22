-- Each grid keeps its own complete inert layout; archived device settings share this validator.
CREATE OR REPLACE FUNCTION eb_private.fn_grid_layouts_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE grid_name text;layout jsonb;entry jsonb;seen text[];allowed text[];
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR value-ARRAY['budgets','accounts','flows','history']<>'{}'::jsonb THEN RETURN false;END IF;
  FOR grid_name,layout IN SELECT key,val FROM jsonb_each(value) AS grids(key,val) LOOP
    allowed:=CASE grid_name WHEN 'budgets' THEN ARRAY['name','theme','iconSet','sharing'] WHEN 'accounts' THEN ARRAY['name','type','description','balance'] WHEN 'flows' THEN ARRAY['name','type','category','account','autoPay','spansPeriod'] ELSE ARRAY['status','name','category','account','amount','due','paid','actionDate'] END;
    seen:=ARRAY[]::text[];
    IF NOT eb_private.fn_json_object_shape(layout,CASE WHEN grid_name='history' AND layout ? 'statuses' THEN ARRAY['version','sizingMode','autoSizedOnce','columns','statuses'] ELSE ARRAY['version','sizingMode','autoSizedOnce','columns'] END)
      OR NOT eb_private.fn_json_integer_valid(layout->'version',2,2)
      OR NOT COALESCE(layout->>'sizingMode' IN ('flex','autoSize'),false)
      OR jsonb_typeof(layout->'autoSizedOnce') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(layout->'columns') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
    IF jsonb_array_length(layout->'columns')<>cardinality(allowed) THEN RETURN false;END IF;
    IF layout ? 'statuses' THEN
      IF jsonb_typeof(layout->'statuses') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
      IF jsonb_array_length(layout->'statuses')>2
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(layout->'statuses') s WHERE s NOT IN ('"resolved"'::jsonb,'"deleted"'::jsonb))
        OR (SELECT count(DISTINCT s) FROM jsonb_array_elements(layout->'statuses') s)<>jsonb_array_length(layout->'statuses') THEN RETURN false;END IF;
    END IF;
    FOR entry IN SELECT v FROM jsonb_array_elements(layout->'columns') v LOOP
      IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry-ARRAY['colId','hide','width']<>'{}'::jsonb
        OR NOT COALESCE(entry->>'colId'=ANY(allowed),false)
        OR jsonb_typeof(entry->'hide') IS DISTINCT FROM 'boolean'
        OR entry->>'colId'=ANY(seen) THEN RETURN false;END IF;
      IF entry ? 'width' AND (layout->>'sizingMode'='flex' OR NOT eb_private.fn_json_integer_valid(entry->'width',60,10000)) THEN RETURN false;END IF;
      seen:=array_append(seen,entry->>'colId');
    END LOOP;
  END LOOP;
  RETURN true;
END $function$;
