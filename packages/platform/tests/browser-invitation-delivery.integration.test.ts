import { afterEach, expect, it, vi } from "vitest";
import { createBrowserInvitationDelivery } from "../src/browser-invitation-delivery.js";
import { platformError } from "@essential-budget/core/errors";
import { parseHostedInvitationLink } from "@essential-budget/core";
import { browserConnection } from "./browser-auth-fixture.js";

const requestId = "00000000-0000-4000-8000-000000000071";
const invitationId = "00000000-0000-4000-8000-000000000072";
const token = "ab".repeat(32),
  stamp = "2026-11-15T12:00:00.000Z";
function fixture(clipboard = true) {
  const lifetime = new AbortController();
  const owner = { linkMaterial: vi.fn(() => ({ invitationId, token })) };
  const effects = {
    writeText: vi.fn<(value: string) => Promise<void>>(async () => {}),
  };
  const connection = { ...browserConnection };
  const now = vi.fn(() => stamp);
  const delivery = createBrowserInvitationDelivery({
    connection,
    appOrigin: "https://budget.example.test",
    owner,
    lifetime: lifetime.signal,
    now,
    ...(clipboard ? { clipboard: effects } : {}),
  });
  return { delivery, owner, lifetime, effects, connection, now };
}
afterEach(() => vi.useRealTimers());
it("reads a current transient link for manual copying without clipboard access", async () => {
  const f = fixture(false);
  expect(f.delivery.available).toBe(false);
  expect(f.owner.linkMaterial).not.toHaveBeenCalled();
  const link = f.delivery.read(requestId);
  expect(parseHostedInvitationLink(link)).toEqual({
    version: 1,
    connection: browserConnection,
    invitationId,
    token,
  });
  expect(f.owner.linkMaterial).toHaveBeenCalledWith(requestId, stamp);
  await expect(f.delivery.copy(requestId)).rejects.toMatchObject({
    code: "capability_unavailable",
  });
});
it("copies only on an explicit request using current owner authorization", async () => {
  const f = fixture();
  expect(f.effects.writeText).not.toHaveBeenCalled();
  await f.delivery.copy(requestId);
  expect(f.effects.writeText).toHaveBeenCalledTimes(1);
  expect(
    parseHostedInvitationLink(f.effects.writeText.mock.calls[0]![0]).token,
  ).toBe(token);
});
it("captures connection and owner/clipboard methods before callers replace them", async () => {
  const f = fixture(),
    original = f.effects.writeText;
  f.connection.projectReference = "b".repeat(20);
  f.owner.linkMaterial = vi.fn(() => {
    throw new Error("replacement");
  });
  f.effects.writeText = vi.fn(async () => {
    throw new Error("replacement");
  });
  await f.delivery.copy(requestId);
  expect(original).toHaveBeenCalledTimes(1);
  expect(
    parseHostedInvitationLink(original.mock.calls[0]![0]).connection
      .projectReference,
  ).toBe(browserConnection.projectReference);
});
it.each([
  "http://budget.example.test",
  "https://budget.example.test/path",
  "https://budget.example.test/?secret=private",
])("rejects unsupported application origin before delivery %s", (appOrigin) => {
  expect(() =>
    createBrowserInvitationDelivery({
      connection: browserConnection,
      appOrigin,
      owner: { linkMaterial: () => ({ invitationId, token }) },
      lifetime: new AbortController().signal,
      now: () => stamp,
    }),
  ).toThrow();
});
it("rejects a malformed public connection without retaining private input", () => {
  try {
    createBrowserInvitationDelivery({
      connection: { ...browserConnection, password: "private" },
      appOrigin: "https://budget.example.test",
      owner: { linkMaterial: () => ({ invitationId, token }) },
      lifetime: new AbortController().signal,
      now: () => stamp,
    });
    throw new Error("Expected refusal");
  } catch (error) {
    expect(error).toMatchObject({ code: "invalid_input" });
    expect(JSON.stringify(error)).not.toContain("private");
  }
});
it.each(["denied", "not_found", "retry_later"] as const)(
  "refuses %s material without invoking the clipboard",
  async (code) => {
    const f = fixture();
    f.owner.linkMaterial.mockImplementation(() => {
      throw platformError(code);
    });
    await expect(f.delivery.copy(requestId)).rejects.toMatchObject({ code });
    expect(f.effects.writeText).not.toHaveBeenCalled();
  },
);
it("never requests material or writes after lifetime retirement", async () => {
  const f = fixture();
  f.lifetime.abort();
  expect(() => f.delivery.read(requestId)).toThrow();
  await expect(f.delivery.copy(requestId)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.owner.linkMaterial).not.toHaveBeenCalled();
  expect(f.effects.writeText).not.toHaveBeenCalled();
});
it("checks retirement during material retrieval before writing", async () => {
  const f = fixture();
  f.owner.linkMaterial.mockImplementation(() => {
    f.lifetime.abort();
    return { invitationId, token };
  });
  await expect(f.delivery.copy(requestId)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.effects.writeText).not.toHaveBeenCalled();
});
it("does not confirm copy after authority disappears while the clipboard is pending", async () => {
  const f = fixture();
  let release = () => {};
  f.effects.writeText.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const copying = f.delivery.copy(requestId);
  const check = expect(copying).rejects.toMatchObject({ code: "denied" });
  f.owner.linkMaterial.mockImplementation(() => {
    throw platformError("denied");
  });
  release();
  await check;
  expect(f.effects.writeText).toHaveBeenCalledTimes(1);
});
it("bounds a stalled clipboard call and ignores its later settlement", async () => {
  vi.useFakeTimers();
  const f = fixture();
  let release = () => {};
  f.effects.writeText.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const copying = f.delivery.copy(requestId);
  const check = expect(copying).rejects.toMatchObject({ code: "retry_later" });
  await vi.advanceTimersByTimeAsync(10000);
  await check;
  release();
  await Promise.resolve();
  expect(f.effects.writeText).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
it("suppresses completion when the route retires during clipboard work", async () => {
  const f = fixture();
  let release = () => {};
  f.effects.writeText.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const copying = f.delivery.copy(requestId);
  const check = expect(copying).rejects.toMatchObject({ code: "cancelled" });
  f.lifetime.abort();
  await check;
  release();
});
it("sanitizes clipboard errors without leaking link text", async () => {
  const f = fixture();
  f.effects.writeText.mockImplementation(async (link) => {
    throw new Error(link);
  });
  try {
    await f.delivery.copy(requestId);
    throw new Error("Expected refusal");
  } catch (error) {
    expect(error).toMatchObject({ code: "capability_unavailable" });
    expect(JSON.stringify(error)).not.toContain(token);
    expect(error).not.toHaveProperty("cause");
  }
});
it("refuses overlapping and reentrant copies without another native write", async () => {
  const f = fixture();
  let release = () => {};
  const reentrant: Promise<void>[] = [];
  f.owner.linkMaterial.mockImplementationOnce(() => {
    reentrant.push(
      expect(f.delivery.copy(requestId)).rejects.toMatchObject({
        code: "retry_later",
      }),
    );
    return { invitationId, token };
  });
  f.effects.writeText.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const copying = f.delivery.copy(requestId);
  await expect(f.delivery.copy(requestId)).rejects.toMatchObject({
    code: "retry_later",
  });
  await Promise.all(reentrant);
  release();
  await copying;
  expect(f.effects.writeText).toHaveBeenCalledTimes(1);
  await f.delivery.copy(requestId);
  expect(f.effects.writeText).toHaveBeenCalledTimes(2);
});
it("does not confirm when current link material changes during a native write", async () => {
  const f = fixture();
  f.effects.writeText.mockImplementation(async () => {
    f.owner.linkMaterial.mockReturnValue({
      invitationId,
      token: "cd".repeat(32),
    });
  });
  await expect(f.delivery.copy(requestId)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.effects.writeText).toHaveBeenCalledTimes(1);
});
it("sanitizes unexpected material errors for manual and native delivery", async () => {
  const f = fixture();
  f.owner.linkMaterial.mockImplementation(() => {
    throw new Error(token);
  });
  expect(() => f.delivery.read(requestId)).toThrow(
    expect.objectContaining({ code: "invalid_input" }),
  );
  await expect(f.delivery.copy(requestId)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(f.effects.writeText).not.toHaveBeenCalled();
  f.owner.linkMaterial.mockReturnValue({ invitationId, token });
  await f.delivery.copy(requestId);
  expect(f.effects.writeText).toHaveBeenCalledTimes(1);
});
