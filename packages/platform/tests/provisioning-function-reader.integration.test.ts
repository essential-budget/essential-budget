import { afterEach, expect, it, vi } from "vitest";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import { createProvisioningFunctionReader as create } from "../src/provisioning-function-reader.js";
const manifest = () => ({
  format: 1,
  functions: hostedFunctionCatalog.map(({ service }) => ({
    service,
    sha256: "a".repeat(64),
    byteSize: 1,
  })),
});
const credential = { managementToken: "sbp_fc_synthetic_only" },
  reference = "abcdefghijklmnopqrst";
const signal = () => new AbortController().signal;
function reply(url: string, body: unknown, status = 200) {
  const response = Response.json(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
afterEach(() => vi.restoreAllMocks());
it("captures the full build and transient credential while issuing one fixed read", async () => {
  const build = manifest(),
    token = { ...credential },
    calls: RequestInit[] = [];
  const effects = {
    async fetch(url: string, init: RequestInit & { cache: "no-store" }) {
      calls.push(init);
      token.managementToken = "changed";
      build.functions[0]!.sha256 = "b".repeat(64);
      effects.fetch = async () => {
        throw new Error("replaced");
      };
      return reply(url, []);
    },
  };
  const reader = create(build, {}, effects);
  const result = await reader.read(reference, token, signal());
  expect(result.functions[0]!.artifact.sha256).toBe("a".repeat(64));
  expect(result.functions.every((entry) => entry.observed === null)).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.method).toBe("GET");
  expect(calls[0]!.body).toBeUndefined();
  expect(calls[0]!.headers).toMatchObject({
    Authorization: "Bearer " + credential.managementToken,
  });
  expect(calls[0]!.redirect).toBe("error");
  expect(calls[0]!.signal!.aborted).toBe(true);
  expect(await reader.read(reference, credential, signal())).toMatchObject({
    projectReference: reference,
  });
  expect(calls).toHaveLength(2);
});
it.each([
  [400, "capability_unavailable"],
  [401, "denied"],
  [403, "denied"],
  [404, "not_found"],
  [429, "retry_later"],
  [500, "retry_later"],
] as const)(
  "does not turn HTTP %s into an empty function set",
  async (status, code) => {
    const fetch = vi.fn(async (url: string) =>
      reply(url, { private: "upstream-diagnostic" }, status),
    );
    await expect(
      create(manifest(), {}, { fetch }).read(reference, credential, signal()),
    ).rejects.toThrow(code);
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);
it("reads provider-compatible null metadata as unknown within the complete build set", async () => {
  const fetch = vi.fn(async (url: string) =>
    reply(url, [
      {
        id: "synthetic-function",
        slug: "eb-images",
        name: "images",
        status: "ACTIVE",
        version: 1,
        created_at: 0,
        updated_at: 1000,
        verify_jwt: null,
        import_map: null,
        entrypoint_path: null,
        ezbr_sha256: null,
      },
    ]),
  );
  const result = await create(manifest(), {}, { fetch }).read(
    reference,
    credential,
    signal(),
  );
  expect(result.functions[0]!.observed).toMatchObject({
    id: "synthetic-function",
    status: "ACTIVE",
    verifyJwt: null,
    bundleSha256: null,
  });
  expect(result.functions[0]!.verifyJwt).toBe(true);
  expect(
    result.functions.slice(1).every((entry) => entry.observed === null),
  ).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("refuses malformed remote metadata without repeating the read", async () => {
  const fetch = vi.fn(async (url: string) => reply(url, { functions: [] }));
  await expect(
    create(manifest(), {}, { fetch }).read(reference, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("requires a complete manifest and valid scope before external work", async () => {
  const fetch = vi.fn(async (url: string) => reply(url, []));
  expect(() => create({ format: 1, functions: [] }, {}, { fetch })).toThrow();
  await expect(
    create(manifest(), {}, { fetch }).read("../outside", credential, signal()),
  ).rejects.toThrow("invalid_input");
  expect(fetch).not.toHaveBeenCalled();
});
it("does not publish a decoded observation after caller retirement", async () => {
  const caller = new AbortController(),
    decode = TextDecoder.prototype.decode;
  vi.spyOn(TextDecoder.prototype, "decode").mockImplementation(function (
    this: InstanceType<typeof TextDecoder>,
    ...args
  ) {
    const value = decode.apply(this, args);
    caller.abort();
    return value;
  });
  const fetch = vi.fn(async (url: string) => reply(url, []));
  await expect(
    create(manifest(), {}, { fetch }).read(
      reference,
      credential,
      caller.signal,
    ),
  ).rejects.toThrow("cancelled");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("bounds a provider that never settles and retires the request signal", async () => {
  let owned: AbortSignal | null | undefined;
  const fetch = vi.fn(
    (url: string, init: RequestInit & { cache: "no-store" }) => {
      expect(url).toBe(
        "https://api.supabase.com/v1/projects/" + reference + "/functions",
      );
      owned = init.signal;
      return new Promise<Response>(() => {});
    },
  );
  await expect(
    create(manifest(), { timeoutMs: 10 }, { fetch }).read(
      reference,
      credential,
      signal(),
    ),
  ).rejects.toThrow("retry_later");
  expect(owned!.aborted).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("refuses a redirected reply instead of trusting another resource's function set", async () => {
  const fetch = vi.fn(async () =>
    reply("https://untrusted.invalid/functions", []),
  );
  await expect(
    create(manifest(), {}, { fetch }).read(reference, credential, signal()),
  ).rejects.toThrow("capability_unavailable");
  expect(fetch).toHaveBeenCalledTimes(1);
});
