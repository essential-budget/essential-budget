// Synthetic authenticated command fixtures shared by real disposable database tests.
export const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export const budget = id(20);
export const json = (value: unknown) =>
  `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
export const fixture = `
  INSERT INTO auth.users(id) VALUES ${[1, 2, 3, 4, 5, 6].map((n) => `('${id(n)}')`).join(",")};
  INSERT INTO auth.sessions(id, user_id) VALUES ${[1, 2, 3, 4, 5, 6].map((n) => `('${id(100 + n)}', '${id(n)}')`).join(",")};
  SELECT public.fn_provision_first_owner('${id(1)}');
  INSERT INTO public.instance_members(user_id, role) VALUES ('${id(2)}', 'member'), ('${id(4)}', 'member'), ('${id(5)}', 'administrator'), ('${id(6)}', 'member');
  INSERT INTO public.budgets(id, name, currency) VALUES ('${budget}', 'Synthetic original', 'JPY');
  INSERT INTO public.budget_access(budget_id, user_id, role) VALUES ('${budget}', '${id(1)}', 'owner'), ('${budget}', '${id(2)}', 'edit'), ('${budget}', '${id(4)}', 'owner'), ('${budget}', '${id(6)}', 'view');
  INSERT INTO public.scope_revisions(kind, id) VALUES ('budget', '${budget}');`;
export const claims = (
  actor = 1,
) => `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims',
  ${json({ sub: id(actor), role: "authenticated", session_id: id(100 + actor) })}::text, true);`;
