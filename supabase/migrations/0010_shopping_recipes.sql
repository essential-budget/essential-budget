CREATE TABLE public.shopping_lists (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_shopping_lists_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_shopping_lists_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT ck_shopping_lists_name CHECK (length(btrim(name)) > 0),
  archived boolean NOT NULL DEFAULT false,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  created_by uuid CONSTRAINT fk_shopping_lists_actor REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_shopping_lists_budget_id UNIQUE (budget_id, id)
);
CREATE INDEX idx_shopping_lists_order ON public.shopping_lists(budget_id, archived, sort_order, id);

CREATE TABLE public.shopping_items (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_shopping_items_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  list_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT ck_shopping_items_name CHECK (length(btrim(name)) > 0),
  raw_input text,
  product_key text,
  taxonomy_version public.positive_integer NOT NULL DEFAULT 1,
  brand text,
  quantity public.positive_quantity DEFAULT 1,
  unit text,
  category_hint text,
  note text,
  checked boolean NOT NULL DEFAULT false,
  checked_by uuid,
  checked_at timestamptz,
  added_by uuid CONSTRAINT fk_shopping_items_actor REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_to uuid,
  manual_unit_price public.minor_units CONSTRAINT ck_shopping_items_manual_price CHECK (manual_unit_price >= 0),
  closed_out_receipt_id uuid,
  actual_unit_price public.minor_units,
  planned_unit_price public.minor_units CONSTRAINT ck_shopping_items_planned_price CHECK (planned_unit_price >= 0),
  closeout_snapshot jsonb CONSTRAINT ck_shopping_items_closeout_snapshot CHECK (jsonb_typeof(closeout_snapshot) = 'object'),
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_shopping_items_budget_id UNIQUE (budget_id, id),
  CONSTRAINT ck_shopping_items_checked CHECK ((checked = (checked_at IS NOT NULL)) AND (checked OR checked_by IS NULL)),
  CONSTRAINT ck_shopping_items_closeout CHECK ((closed_out_receipt_id IS NOT NULL AND closeout_snapshot IS NOT NULL)
    OR (closed_out_receipt_id IS NULL AND closeout_snapshot IS NULL AND actual_unit_price IS NULL AND planned_unit_price IS NULL)),
  CONSTRAINT fk_shopping_items_list FOREIGN KEY (budget_id, list_id) REFERENCES public.shopping_lists(budget_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_shopping_items_checker FOREIGN KEY (budget_id, checked_by) REFERENCES public.budget_access(budget_id, user_id) ON DELETE SET NULL (checked_by),
  CONSTRAINT fk_shopping_items_assignment FOREIGN KEY (budget_id, assigned_to) REFERENCES public.budget_access(budget_id, user_id) ON DELETE SET NULL (assigned_to),
  CONSTRAINT fk_shopping_items_closeout FOREIGN KEY (budget_id, closed_out_receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_shopping_items_order ON public.shopping_items(budget_id, list_id, checked, sort_order, id);

CREATE TABLE public.recipes (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_recipes_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_recipes_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  title text NOT NULL CONSTRAINT ck_recipes_title CHECK (length(btrim(title)) > 0),
  instructions text,
  servings public.positive_integer,
  prep_minutes public.nonnegative_integer,
  cook_minutes public.nonnegative_integer,
  source_url text,
  created_by uuid CONSTRAINT fk_recipes_actor REFERENCES public.users(id) ON DELETE SET NULL,
  archived boolean NOT NULL DEFAULT false,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  search_language text NOT NULL DEFAULT 'english',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_recipes_budget_id UNIQUE (budget_id, id)
);
CREATE INDEX idx_recipes_order ON public.recipes(budget_id, archived, sort_order, id);
CREATE INDEX idx_recipes_search ON public.recipes USING gin(search_vector);
CREATE INDEX idx_recipes_partial ON public.recipes USING gin(title extensions.gin_trgm_ops);

CREATE TABLE public.recipe_ingredients (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_recipe_ingredients_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  recipe_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT ck_recipe_ingredients_name CHECK (length(btrim(name)) > 0),
  raw_input text,
  product_key text,
  taxonomy_version public.positive_integer NOT NULL DEFAULT 1,
  brand text,
  quantity public.positive_quantity DEFAULT 1,
  unit text,
  category_hint text,
  note text,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT fk_recipe_ingredients_recipe FOREIGN KEY (budget_id, recipe_id) REFERENCES public.recipes(budget_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_recipe_ingredients_order ON public.recipe_ingredients(budget_id, recipe_id, sort_order, id);

CREATE TABLE public.recipe_images (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_recipe_images_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  recipe_id uuid NOT NULL,
  object_id uuid NOT NULL,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  is_primary boolean NOT NULL DEFAULT false,
  created_by uuid CONSTRAINT fk_recipe_images_actor REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_recipe_images_object UNIQUE (recipe_id, object_id),
  CONSTRAINT fk_recipe_images_recipe FOREIGN KEY (budget_id, recipe_id) REFERENCES public.recipes(budget_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_recipe_images_object FOREIGN KEY (budget_id, object_id) REFERENCES public.file_objects(budget_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX idx_recipe_images_primary ON public.recipe_images(recipe_id) WHERE is_primary;
CREATE INDEX idx_recipe_images_order ON public.recipe_images(budget_id, recipe_id, sort_order, id);

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['shopping_lists', 'shopping_items', 'recipes', 'recipe_ingredients', 'recipe_images'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;
