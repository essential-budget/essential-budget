import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformErrorSchema } from "../../packages/core/src/errors.js";
import { databaseFailure } from "../../packages/platform/src/database-errors.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, claims, id, budget, json } from "./mutation-fixture.js";

const requestId = id(200);
const create = {
  command: "budget.create",
  requestId,
  input: { name: "Synthetic new", currency: "JPY" },
};
const update = {
  command: "budget.update",
  requestId,
  budgetId: budget,
  expectedVersion: 2,
  patch: { name: "Synthetic updated" },
};
const command = (request: unknown) =>
  `PERFORM public.fn_budget_mutate(${json(request)})`;

describe.each(["local", "hosted"] as const)(
  "%s actual SQL error mapping",
  (mode) => {
    let database: DisposableDatabase;
    beforeAll(async () => {
      database = await DisposableDatabase.create();
      if (mode === "hosted")
        await database.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
      const { manifest, sources } = readMigrations(process.cwd());
      await database.sql(migrationTransaction(manifest, mode, sources));
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });
    const failure = async (statement: string, setup = "") => {
      const output = await database.sql(`\\set QUIET on
      BEGIN; ${setup}
      DO $capture$ DECLARE state text; message text; detail text; hint text;
      BEGIN
        BEGIN ${statement};
        EXCEPTION WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE, message=MESSAGE_TEXT, detail=PG_EXCEPTION_DETAIL, hint=PG_EXCEPTION_HINT;
          PERFORM set_config('synthetic.error',jsonb_build_object('code',state,'message',message,'details',detail,'hint',hint,'requestId','untrusted')::text,true);
          RETURN;
        END;
        RAISE EXCEPTION 'Expected failed database operation';
      END $capture$;
      SELECT current_setting('synthetic.error'); ROLLBACK;`);
      const raw: unknown = JSON.parse(output.split("\n").at(-1) ?? "");
      const result = databaseFailure(raw, {
        authority: "user",
        operation: "mutation",
        requestId,
      });
      expect(platformErrorSchema.safeParse(result).success).toBe(true);
      expect(result.parameters).toEqual({});
      expect(result.requestId).toBe(requestId);
      expect(result).not.toHaveProperty("message");
      expect(result).not.toHaveProperty("details");
      expect(result).not.toHaveProperty("hint");
      return result;
    };

    it("maps actual exact money validation and overflow without numeric coercion", async () => {
      expect(
        (
          await failure(
            "PERFORM eb_private.fn_json_minor_units('9007199254740992')",
          )
        ).code,
      ).toBe("amount_overflow");
      expect(
        (await failure("PERFORM eb_private.fn_json_minor_units('0.5')")).code,
      ).toBe("invalid_input");
      expect(
        (await failure("PERFORM eb_private.fn_json_minor_units('null')")).code,
      ).toBe("invalid_input");
    });
    it("sanitizes genuine database date, constraint and direct privilege diagnostics", async () => {
      expect((await failure("PERFORM '2026-02-30'::date")).code).toBe(
        "invalid_date",
      );
      expect(
        (
          await failure(
            "INSERT INTO public.budgets(name,currency) VALUES(NULL,'JPY')",
          )
        ).code,
      ).toBe("invalid_input");
      expect(
        (
          await failure(
            "PERFORM 1 FROM public.users",
            `SET LOCAL ROLE ${mode === "local" ? "eb_local_app" : "authenticated"};`,
          )
        ).code,
      ).toBe("denied");
    });
    it("maps the actual immutable-image trigger instead of suggesting a temporary retry", async () => {
      const result = await failure(
        `UPDATE public.file_objects SET byte_size=78 WHERE id='${id(700)}'`,
        `INSERT INTO public.budgets(id,name,currency) VALUES('${budget}','Synthetic files','JPY');
         INSERT INTO public.file_objects(id,budget_id,kind,mime_type,sha256,byte_size,width,height)
         VALUES('${id(700)}','${budget}','image','image/png',repeat('a',64),77,3,2);`,
      );
      expect(result.code).toBe("immutable_file");
      expect(result.retryable).toBe(false);
    });
    it("keeps required membership/recovery separate from denied or failed operations", async () => {
      if (mode === "local") {
        expect(
          (
            await failure(
              command(create),
              "SET LOCAL ROLE eb_local_app; SELECT public.fn_initialize_local_identity();",
            )
          ).code,
        ).toBe("recovery_required");
      } else {
        expect(
          (await failure(command(create), `${fixture} ${claims(3)}`)).code,
        ).toBe("membership_required");
        expect(
          (await failure(command(create), "SET LOCAL ROLE authenticated;"))
            .code,
        ).toBe("unauthenticated");
      }
    });
    if (mode === "hosted") {
      it("maps actual authorized version conflicts and deduplication mismatch", async () => {
        expect(
          (await failure(command(update), `${fixture} ${claims()}`)).code,
        ).toBe("version_conflict");
        expect(
          (
            await failure(
              command({
                ...create,
                input: { ...create.input, name: "Synthetic different" },
              }),
              `${fixture} ${claims()} SELECT public.fn_budget_mutate(${json(create)});`,
            )
          ).code,
        ).toBe("duplicate_request_mismatch");
      });
      it("returns the same denial for absent and foreign targets even with stale versions", async () => {
        for (const budgetId of [budget, id(999)])
          expect(
            (
              await failure(
                command({ ...update, budgetId }),
                `${fixture} ${claims(5)}`,
              )
            ).code,
          ).toBe("denied");
      });
    }
  },
);
