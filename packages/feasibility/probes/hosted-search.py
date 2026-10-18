"""Opt-in managed search-document validation plus personal-secret regression."""

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

spec = importlib.util.spec_from_file_location("hosted_personal_secrets", Path(__file__).with_name("hosted-personal-secrets.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SearchProbe(module.SecretProbe):
    def validate_search(self):
        compiled = subprocess.run(["bun", "--eval", "import {fixture} from './scripts/tests/history-fixture.ts'; process.stdout.write(fixture);"],
                                  cwd=self.repo_root, capture_output=True, text=True, timeout=15)
        assert compiled.returncode == 0, "Synthetic history fixture compilation failed"
        # All rows are synthetic and rolled back. The inherited proof leaves
        # exactly its owner after verifying member deletion; no real user is read.
        self.query("search-managed-documents", "BEGIN; " + compiled.stdout + """
          DO $guard$ BEGIN IF (SELECT count(*) FROM public.users)<>1 THEN
            RAISE EXCEPTION 'Synthetic identity fixture differs'; END IF; END $guard$;
          INSERT INTO public.user_themes(owner_user_id,name,theme_data) SELECT id,'Running payments','{}' FROM public.users;
          INSERT INTO public.icon_sets(owner_user_id,name) SELECT id,'Running payments' FROM public.users;
          INSERT INTO public.recipes(id,budget_id,title) VALUES ('00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000001','Running payments');
          INSERT INTO public.recipe_ingredients(budget_id,recipe_id,name) VALUES ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000501','Running payments');
          INSERT INTO public.receipt_lines(budget_id,receipt_id,line_number,raw_text,total_price) VALUES ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000090',1,'Running payments',100);
          UPDATE public.history SET name='Running payments';
          UPDATE public.receipts SET merchant_raw='Running payments';
          DO $checks$
          DECLARE resource text; field text; valid boolean;
          BEGIN
            IF eb_private.fn_search_language(' ES-MX ')<>'spanish'
              OR eb_private.fn_search_configuration('untrusted.dictionary')<>'pg_catalog.simple'
              OR eb_private.fn_search_money(-1001,'BHD') NOT LIKE '%1.001%'
              OR '500' ILIKE eb_private.fn_search_literal_pattern('50%') THEN
              RAISE EXCEPTION 'Search mapping or literal query control failed'; END IF;
            FOREACH resource IN ARRAY ARRAY['history','user_themes','icon_sets','receipts','receipt_lines','recipes','recipe_ingredients'] LOOP
              EXECUTE format('SELECT bool_and(search_vector @@ websearch_to_tsquery(''pg_catalog.english'',''run payment'')) FROM public.%I',resource) INTO valid;
              IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'English document control failed'; END IF;
              field := CASE resource WHEN 'receipts' THEN 'merchant_raw' WHEN 'receipt_lines' THEN 'raw_text' WHEN 'recipes' THEN 'title' ELSE 'name' END;
              EXECUTE format('UPDATE public.%I SET %I=''Gatos pequeños'',search_language=''es'',search_text=''forged'',search_vector=NULL',resource,field);
              EXECUTE format('SELECT bool_and(search_language=''spanish'' AND search_vector @@ websearch_to_tsquery(''pg_catalog.spanish'',''gato pequeño'') AND search_text NOT LIKE ''%%forged%%'') FROM public.%I',resource) INTO valid;
              IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Spanish maintained document control failed'; END IF;
              EXECUTE format('UPDATE public.%I SET %I=''東京 食材 বাজার'',search_language=''zh''',resource,field);
              EXECUTE format('SELECT bool_and(search_language=''simple'' AND search_vector @@ websearch_to_tsquery(''pg_catalog.simple'',''食材'') AND search_text ILIKE eb_private.fn_search_literal_pattern(''食材'')) FROM public.%I',resource) INTO valid;
              IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Nonstemming document control failed'; END IF;
            END LOOP;
            IF NOT EXISTS(SELECT 1 FROM public.history WHERE search_text LIKE '%Synthetic original account%'
              AND search_text LIKE '%JPY -100 100%' AND search_text LIKE '%2026-10-01%' AND search_text LIKE '%resolved resuelto%') THEN
              RAISE EXCEPTION 'History retained-term control failed'; END IF;
          END $checks$;
        """ + (self.repo_root / "scripts/tests/search-reindex-hosted-fixture.sql").read_text() + """
          ROLLBACK;
        """)
        self.record("search-managed-documents", "passed; seven maintained row families, English/Spanish stemming, nonstemming text, literal partial queries and retained history terms")
        self.record("search-managed-reindex", "passed; seven bounded resource jobs, canonical receipts, business preservation, request replay, claim fencing, generation supersession and full rollback on lease expiry during progress; runtime worker lifecycle and feature endpoints remain pending")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-hosted-validation", action="store_true", required=True)
    parser.parse_args()
    os.umask(0o077)
    probe = SearchProbe(json.load(sys.stdin))
    probe.ledger["purpose"] = "02.5 managed search documents and secret regression on disposable test hosting"
    paths = sorted(set(subprocess.check_output(["git", "ls-files", "-c", "-o", "--exclude-standard", "-z"], cwd=probe.repo_root).decode().split("\0")) - {""})
    for relative in paths:
        path = probe.repo_root / relative
        if relative.startswith("docs/") or not path.is_file():
            continue
        source = path.read_bytes()
        target = probe.directory / "source" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source)
        probe.ledger["source_inputs"][relative] = hashlib.sha256(source).hexdigest()
    probe.save()
    failed = False
    try:
        probe.setup()
        probe.migrate()
        probe.validate_secrets()
        probe.validate_search()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        failure = {"stage": "search-documents", "type": type(error).__name__}
        if type(error) is AssertionError:
            failure["reason"] = str(error)
        probe.ledger.setdefault("failures", []).append(failure)
        probe.save()
        print("Hosted search check incomplete:", json.dumps(failure), flush=True)
    try:
        probe.cleanup()
    except (Exception, KeyboardInterrupt) as error:
        failed = True
        probe.ledger.setdefault("failures", []).append({"stage": "cleanup", "type": type(error).__name__})
        probe.save()
        print("Guarded search cleanup incomplete; private receipt retained.", flush=True)
    print("Hosted search proof and cleanup " + ("incomplete." if failed else "passed."), flush=True)
    sys.exit(1 if failed else 0)
