import { afterEach, expect, it, vi } from "vitest";
import { createProvisioningMigrationReader as create } from "../src/provisioning-migration-reader.js";

const migration = {
  id: "0001_shared",
  scope: "shared",
  file: "supabase/migrations/0001_shared.sql",
  sha256: "a".repeat(64),
};
const manifest = { format: 1, postgresMajor: 17, migrations: [migration] };
const credential = { managementToken: "sbp_fc_synthetic_only" },
  ref = "abcdefghijklmnopqrst";
const catalog = [
  { postgres_major: 17, installation_exists: true, ledger_exists: true },
];
const ledger = [
  {
    ledger: {
      postgresMajor: 17,
      installation: [{ singleton: true, mode: "hosted" }],
      migrations: [],
    },
  },
];
const signal = () => new AbortController().signal;
function reply(url: string, data: unknown, status = 201) {
  const response = Response.json(data, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
afterEach(() => vi.restoreAllMocks());

it("captures its build, token and effects while reconciling two read-only requests", async () => {
  const input = structuredClone(manifest),
    token = { ...credential },
    calls: RequestInit[] = [];
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push(init);
      input.migrations[0]!.sha256 = "b".repeat(64);
      token.managementToken = "changed";
      effects.fetch = async () => {
        throw new Error("replaced");
      };
      return reply(url, calls.length === 1 ? catalog : ledger);
    },
  };
  const reader = create(input, {}, effects);
  expect(await reader.read(ref, token, signal())).toEqual({
    status: "pending",
    appliedCount: 0,
    pending: [migration],
  });
  expect(calls).toHaveLength(2);
  for (const call of calls) {
    expect(call.headers).toMatchObject({
      Authorization: "Bearer " + credential.managementToken,
    });
    expect(JSON.parse(String(call.body))).toMatchObject({
      read_only: true,
      disable_statement_timeout: false,
    });
    expect(call.signal).toBe(calls[0]!.signal);
    expect(call.signal!.aborted).toBe(true);
  }
});
it("returns uninitialized only after one valid absent-catalog response", async () => {
  const fetch = vi.fn(async (url: string) =>
    reply(url, [
      { postgres_major: 17, installation_exists: false, ledger_exists: false },
    ]),
  );
  expect(
    await create(manifest, {}, { fetch }).read(ref, credential, signal()),
  ).toEqual({ status: "uninitialized" });
  expect(fetch).toHaveBeenCalledTimes(1);
});
it.each([
  [401, "denied"],
  [403, "denied"],
  [404, "not_found"],
  [429, "retry_later"],
  [500, "retry_later"],
] as const)(
  "does not turn HTTP %s into an uninitialized installation",
  async (status, code) => {
    const fetch = vi.fn(async (url: string) =>
      reply(url, { private: "upstream-message" }, status),
    );
    await expect(
      create(manifest, {}, { fetch }).read(ref, credential, signal()),
    ).rejects.toThrow(code);
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);
it("checks cancellation after catalog body decoding before reading any ledger", async () => {
  const caller = new AbortController(),
    original = TextDecoder.prototype.decode;
  vi.spyOn(TextDecoder.prototype, "decode").mockImplementation(function (
    this: InstanceType<typeof TextDecoder>,
    ...args
  ) {
    const result = original.apply(this, args);
    caller.abort();
    return result;
  });
  const fetch = vi.fn(async (url: string) => reply(url, catalog));
  await expect(
    create(manifest, {}, { fetch }).read(ref, credential, caller.signal),
  ).rejects.toThrow("cancelled");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("uses one deadline across catalog and ledger instead of starting a new wait", async () => {
  const deadline = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValue(deadline.signal);
  const fetch = vi.fn(async (url: string) => {
    if (fetch.mock.calls.length === 1) return reply(url, catalog);
    return new Promise<Response>(() => {});
  });
  const result = create(manifest, {}, { fetch }).read(
    ref,
    credential,
    signal(),
  );
  const failure = expect(result).rejects.toThrow("retry_later");
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  deadline.abort();
  await failure;
  expect(timeout).toHaveBeenCalledTimes(1);
});
it("refuses invalid build input and project destinations before network effects", async () => {
  const fetch = vi.fn(async () => {
    throw new Error("must not fetch");
  });
  expect(() =>
    create({ ...manifest, migrations: [migration, migration] }, {}, { fetch }),
  ).toThrow("order");
  await expect(
    create(manifest, {}, { fetch }).read("../other", credential, signal()),
  ).rejects.toThrow("invalid_input");
  expect(fetch).not.toHaveBeenCalled();
});
