-- Stable read-only input for the raw database type contract.
WITH columns AS (
  SELECT n.nspname AS schema, c.relname AS table_name, a.attnum,
    jsonb_build_object(
      'name', a.attname,
      'scalar', COALESCE(element_base.typname, element.typname, base.typname, t.typname),
      'array', COALESCE(base.typelem, t.typelem) <> 0,
      'nullable', NOT (a.attnotnull OR t.typnotnull),
      'hasDefault', d.oid IS NOT NULL
    ) AS data
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
  LEFT JOIN pg_catalog.pg_type base ON base.oid = NULLIF(t.typbasetype, 0)
  LEFT JOIN pg_catalog.pg_type element ON element.oid = NULLIF(COALESCE(base.typelem, t.typelem), 0)
  LEFT JOIN pg_catalog.pg_type element_base ON element_base.oid = NULLIF(element.typbasetype, 0)
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
  WHERE n.nspname IN ('public', 'eb_private') AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend dep WHERE dep.objid = c.oid AND dep.classid = 'pg_class'::regclass AND dep.deptype = 'e')
), tables AS (
  SELECT jsonb_build_object('schema', schema, 'name', table_name, 'columns', jsonb_agg(data ORDER BY attnum)) AS data
  FROM columns GROUP BY schema, table_name
), functions AS (
  SELECT jsonb_build_object('schema', n.nspname, 'name', p.proname,
    'args', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', p.proargnames[arg.ordinality],
      'scalar', COALESCE(aeb.typname, ae.typname, ab.typname, at.typname), 'array', COALESCE(ab.typelem, at.typelem) <> 0) ORDER BY arg.ordinality)
      FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY arg(type_id, ordinality)
      JOIN pg_catalog.pg_type at ON at.oid = arg.type_id
      LEFT JOIN pg_catalog.pg_type ab ON ab.oid = NULLIF(at.typbasetype, 0)
      LEFT JOIN pg_catalog.pg_type ae ON ae.oid = NULLIF(COALESCE(ab.typelem, at.typelem), 0)
      LEFT JOIN pg_catalog.pg_type aeb ON aeb.oid = NULLIF(ae.typbasetype, 0)), '[]'::jsonb),
    'returns', jsonb_build_object('scalar', COALESCE(reb.typname, re.typname, rb.typname, rt.typname), 'array', COALESCE(rb.typelem, rt.typelem) <> 0),
    'returnsSet', p.proretset) AS data
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_type rt ON rt.oid = p.prorettype
  LEFT JOIN pg_catalog.pg_type rb ON rb.oid = NULLIF(rt.typbasetype, 0)
  LEFT JOIN pg_catalog.pg_type re ON re.oid = NULLIF(COALESCE(rb.typelem, rt.typelem), 0)
  LEFT JOIN pg_catalog.pg_type reb ON reb.oid = NULLIF(re.typbasetype, 0)
  WHERE n.nspname IN ('public', 'eb_private') AND p.prokind = 'f'
    AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend dep WHERE dep.objid = p.oid AND dep.classid = 'pg_proc'::regclass AND dep.deptype = 'e')
)
SELECT jsonb_build_object('tables', COALESCE((SELECT jsonb_agg(data ORDER BY data->>'schema', data->>'name') FROM tables), '[]'::jsonb),
  'functions', COALESCE((SELECT jsonb_agg(data ORDER BY data->>'schema', data->>'name') FROM functions), '[]'::jsonb));
