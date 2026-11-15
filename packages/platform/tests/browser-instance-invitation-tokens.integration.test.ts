import { expect, it, vi } from "vitest";
import { instanceInvitationTokenMaterialSchema } from "@essential-budget/core";
import { createBrowserInstanceInvitationTokens } from "../src/browser-instance-invitation-tokens.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
const sequence =
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
function controlled(fill: (bytes: Uint8Array) => void) {
  const provider = { getRandomValues: crypto.getRandomValues.bind(crypto) };
  const random = vi
    .spyOn(provider, "getRandomValues")
    .mockImplementation(<T extends ArrayBufferView>(value: T): T => {
      if (!(value instanceof Uint8Array))
        throw new Error("Unexpected random target type");
      fill(value);
      return value;
    });
  return { provider, random };
}
it("uses the actual browser CSPRNG and standard digest with only transient fields", () => {
  const material = createBrowserInstanceInvitationTokens().generate(
    new AbortController().signal,
  );
  expect(instanceInvitationTokenMaterialSchema.parse(material)).toEqual(
    material,
  );
  expect(Object.keys(material)).toEqual(["token", "tokenDigest"]);
  expect(material.tokenDigest).toBe(
    instanceInvitationTokenDigest(material.token),
  );
});
it("requests fresh 32-byte buffers and erases them after each successful generation", () => {
  const buffers: Uint8Array[] = [];
  let offset = 0;
  const f = controlled((bytes) => {
    expect(bytes.byteLength).toBe(32);
    buffers.push(bytes);
    for (let i = 0; i < 32; i++) bytes[i] = i + offset;
    offset++;
  });
  const tokens = createBrowserInstanceInvitationTokens(f.provider),
    signal = new AbortController().signal;
  const first = tokens.generate(signal),
    second = tokens.generate(signal);
  expect(first).toEqual({
    token: sequence,
    tokenDigest:
      "6c86c6aac5fb24bcf5d9939cb7d7d5645ce39418f449e03b262dd4fa14b4b92b",
  });
  expect(second.token).not.toBe(first.token);
  expect(f.random).toHaveBeenCalledTimes(2);
  expect(buffers[0]).not.toBe(buffers[1]);
  for (const bytes of buffers) expect([...bytes]).toEqual(Array(32).fill(0));
});
it("captures the random method before caller-owned properties change", () => {
  const f = controlled((bytes) => bytes.fill(255)),
    tokens = createBrowserInstanceInvitationTokens(f.provider);
  f.provider.getRandomValues = () => {
    throw new Error("Replaced provider must not run");
  };
  expect(tokens.generate(new AbortController().signal)).toEqual({
    token: "f".repeat(64),
    tokenDigest:
      "df0790f236013511e91fa4532fb7761f62320a51a3868dabf4a13fe5f53e3263",
  });
  expect(f.random).toHaveBeenCalledTimes(1);
});
it("refuses pre-canceled lifetimes without invoking randomness", () => {
  const f = controlled((bytes) => bytes.fill(1)),
    controller = new AbortController();
  controller.abort();
  expect(() =>
    createBrowserInstanceInvitationTokens(f.provider).generate(
      controller.signal,
    ),
  ).toThrowError(expect.objectContaining({ code: "cancelled" }));
  expect(f.random).not.toHaveBeenCalled();
});
it("discards and clears material if the random effect retires the caller", () => {
  const controller = new AbortController();
  let owned: Uint8Array | undefined;
  const f = controlled((bytes) => {
    owned = bytes;
    bytes.fill(1);
    controller.abort();
  });
  let error: unknown;
  try {
    createBrowserInstanceInvitationTokens(f.provider).generate(
      controller.signal,
    );
  } catch (value) {
    error = value;
  }
  expect(error).toMatchObject({ code: "cancelled" });
  expect(error).not.toHaveProperty("cause");
  expect(owned).toEqual(new Uint8Array(32));
});
it("clears partial random material and redacts the provider exception without fallback", () => {
  let owned: Uint8Array | undefined;
  const f = controlled((bytes) => {
    owned = bytes;
    bytes.fill(255);
    throw new Error("synthetic-private " + "f".repeat(64));
  });
  let error: unknown;
  try {
    createBrowserInstanceInvitationTokens(f.provider).generate(
      new AbortController().signal,
    );
  } catch (value) {
    error = value;
  }
  expect(error).toMatchObject({ code: "capability_unavailable" });
  expect(error).not.toHaveProperty("cause");
  expect(JSON.stringify(error)).not.toContain("synthetic-private");
  expect(JSON.stringify(error)).not.toContain("f".repeat(64));
  expect(owned).toEqual(new Uint8Array(32));
  expect(f.random).toHaveBeenCalledTimes(1);
});
it.each([null, {}, { getRandomValues: null }])(
  "refuses unavailable randomness without a fallback %#",
  (provider) => {
    let error: unknown;
    try {
      Reflect.apply(createBrowserInstanceInvitationTokens, undefined, [
        provider,
      ]);
    } catch (value) {
      error = value;
    }
    expect(error).toMatchObject({ code: "capability_unavailable" });
    expect(error).not.toHaveProperty("cause");
  },
);
