export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const budget = id(1),
  account = id(10),
  category = id(20),
  flow = id(30),
  otherFlow = id(31);
export const schedule = id(40),
  otherSchedule = id(41),
  history = id(50),
  source = id(70),
  transaction = id(80),
  receipt = id(90);
const change = id(60);
export const fixture = `
  INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic occurrence budget', 'JPY');
  INSERT INTO public.accounts (id, budget_id, name, type) VALUES ('${account}', '${budget}', 'Synthetic account', 'checking');
  INSERT INTO public.categories (id, budget_id, name, type) VALUES ('${category}', '${budget}', 'Synthetic category', 'expense');
  INSERT INTO public.flows (id, budget_id, account_id, category_id, name) VALUES
    ('${flow}', '${budget}', '${account}', '${category}', 'Synthetic flow'),
    ('${otherFlow}', '${budget}', '${account}', '${category}', 'Synthetic other flow');
  INSERT INTO public.schedules (id, budget_id, flow_id, amount, kind, one_time_date) VALUES
    ('${schedule}', '${budget}', '${flow}', 100, 'one-time', '2026-10-01'),
    ('${otherSchedule}', '${budget}', '${otherFlow}', 100, 'one-time', '2026-10-01');
  INSERT INTO public.occurrence_changes (id, budget_id, flow_id, schedule_id, position) VALUES ('${change}', '${budget}', '${flow}', '${schedule}', 1);
  INSERT INTO public.history (id, budget_id, flow_id, schedule_id, live_schedule_id, position, status, due_date, pay_on_date, paid_date,
    name, amount, account_id, category_id, change_id, account_snapshot, category_snapshot, schedule_snapshot)
    VALUES ('${history}', '${budget}', '${flow}', '${schedule}', '${schedule}', 1, 'resolved', '2026-10-01', '2026-10-01', '2026-10-01',
      'Synthetic history', -100, '${account}', '${category}', '${change}',
      '{"id":"${account}","name":"Synthetic original account","type":"checking","iconName":null}', '{"id":"${category}","name":"Synthetic original category","type":"expense","iconName":null,"parent":null,"paletteIndex":0}',
      '{"id":"${schedule}","flowId":"${flow}","amount":100,"timing":{"kind":"one-time","oneTimeDate":"2026-10-01","startingPosition":1,"endDate":null}}');
  INSERT INTO public.receipts (id, budget_id, currency) VALUES ('${receipt}', '${budget}', 'JPY');`;
