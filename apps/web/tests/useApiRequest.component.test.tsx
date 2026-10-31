import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/platform";
import { useApiRequest } from "../src/useApiRequest.js";
const present = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@ionic/react", () => ({ useIonToast: () => [present] }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
beforeEach(() => {
  present.mockClear();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
it("returns committed success despite throwing observers and always settles", async () => {
  const { result } = renderHook(useApiRequest);
  const settled = vi.fn(() => {
    throw new Error("cleanup");
  });
  const call = vi.fn(async () => 3);
  const outcome = await result.current.request(call, {
    context: "save",
    successMessage: () => {
      throw new Error("observer");
    },
    onSuccess: () => {
      throw new Error("observer");
    },
    onSettled: settled,
  });
  expect(outcome).toEqual({ ok: true, data: 3, error: null });
  expect(settled).toHaveBeenCalledOnce();
  expect(call).toHaveBeenCalledWith(
    expect.objectContaining({
      correlationId: expect.any(String),
      optimistic: false,
    }),
  );
});
it("propagates sanitized conflicts into modals while running conflict and settled handlers", async () => {
  const { result } = renderHook(useApiRequest);
  const conflict = vi.fn();
  const error = vi.fn();
  const settled = vi.fn();
  await expect(
    result.current.requestOrThrow(
      async () => {
        throw platformError("version_conflict");
      },
      {
        context: "save",
        onVersionConflict: conflict,
        onError: error,
        onSettled: settled,
      },
    ),
  ).rejects.toMatchObject({ code: "version_conflict" });
  expect(conflict).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledOnce();
  expect(settled).toHaveBeenCalledOnce();
  expect(present).not.toHaveBeenCalled();
});
it("does not dispatch offline or already-cancelled work and sanitizes unknown dispatched failures", async () => {
  const { result } = renderHook(useApiRequest);
  const call = vi.fn(async () => {
    throw new Error("PRIVATE");
  });
  const settled = vi.fn();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  expect(
    await result.current.request(call, { context: "save", onSettled: settled }),
  ).toMatchObject({ ok: false, offline: true, error: { code: "retry_later" } });
  const abort = new AbortController();
  abort.abort();
  expect(
    await result.current.request(call, {
      context: "save",
      signal: abort.signal,
      onSettled: settled,
    }),
  ).toMatchObject({ ok: false, error: { code: "cancelled" } });
  expect(call).not.toHaveBeenCalled();
  const failure = await result.current.request(call, {
    context: "save",
    checkOffline: false,
    showErrorToast: false,
    onSettled: settled,
  });
  expect(failure).toMatchObject({
    ok: false,
    error: { code: "transport_outcome_unknown" },
  });
  expect(JSON.stringify(failure)).not.toContain("PRIVATE");
  expect(settled).toHaveBeenCalledTimes(3);
});
it("aborts on unmount and suppresses late notifications while still settling", async () => {
  const { result, unmount } = renderHook(useApiRequest);
  let finish!: (value: number) => void;
  let signal: AbortSignal | undefined;
  const success = vi.fn();
  const settled = vi.fn();
  const operation = result.current.request(
    (options) => {
      signal = options.signal;
      return new Promise<number>((resolve) => {
        finish = resolve;
      });
    },
    {
      context: "save",
      successMessage: "Saved",
      onSuccess: success,
      onSettled: settled,
    },
  );
  unmount();
  expect(signal?.aborted).toBe(true);
  finish(2);
  await operation;
  expect(success).not.toHaveBeenCalled();
  expect(present).not.toHaveBeenCalled();
  expect(settled).toHaveBeenCalledOnce();
});
