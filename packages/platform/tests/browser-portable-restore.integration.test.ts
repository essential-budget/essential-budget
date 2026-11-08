import { afterEach, describe, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import { setup, deferred, id } from "./browser-portable-restore-fixture.js";

afterEach(() => vi.useRealTimers());
describe("sequential grouped portable restore", () => {
  it("uses each file's passphrase for both passes and records exact admission before committing", async () => {
    const fixture = setup(),
      committing = vi.fn((submission) => {
        expect(fixture.commit).not.toHaveBeenCalled();
        expect(submission.summary).toMatchObject({ budgets: 1, images: 1 });
      });
    const passphrases = [
      "synthetic first maple river lantern",
      "synthetic second river lantern compass",
    ];
    const result = await fixture.controller.run(
      fixture.context,
      {
        entries: fixture.files.map((file, index) => ({
          file,
          passphrase: passphrases[index],
        })),
      },
      async () => fixture.choices,
      { committing },
    );
    expect(
      fixture.archive.mock.calls.map((call) => call[1].passphrase),
    ).toEqual([passphrases[0], passphrases[1], passphrases[1]]);
    expect(committing).toHaveBeenCalledExactlyOnceWith({
      request: result.request,
      summary: result.summary,
      devicePreferences: result.devicePreferences,
    });
  });
  it("does not submit when admission tracking fails and still releases every held archive", async () => {
    const fixture = setup();
    await expect(
      fixture.controller.run(
        fixture.context,
        fixture.input,
        async () => fixture.choices,
        {
          committing() {
            throw platformError("recovery_storage");
          },
        },
      ),
    ).rejects.toMatchObject({ code: "recovery_storage" });
    expect(fixture.commit).not.toHaveBeenCalled();
    expect(fixture.workers()).toBe(0);
    expect(fixture.held.every((signal) => signal.aborted)).toBe(true);
  });
  it("verifies all files and projects every stage before uploading, reviewing and submitting", async () => {
    const fixture = setup();
    const choose = vi.fn(async (value) => {
      expect(value).toMatchObject({
        summary: { sourceRows: 4, images: 1, budgets: 1 },
        devicePreferences: {
          language: "es",
          formatLocale: "es-MX",
          theme: "dark",
          fontScale: 1.25,
        },
      });
      expect(fixture.held.every((signal) => !signal.aborted)).toBe(true);
      return fixture.choices;
    });
    const result = await fixture.controller.run(
      fixture.context,
      fixture.input,
      choose,
    );
    expect(result.summary).toMatchObject({
      sourceRows: 4,
      images: 1,
      budgets: 1,
    });
    expect(result.receipt).toEqual({
      requestId: result.request.requestId,
      jobId: id(95),
    });
    expect(result.request.preferences).toEqual({
      settings: "keep-current",
      notifications: "keep-current",
      expectedSha256: "c".repeat(64),
    });
    expect(result.devicePreferences).toMatchObject({
      language: "es",
      fontScale: 1.25,
    });
    expect(result.archiveCleanup).toEqual(["complete", "complete", "complete"]);
    expect(result.stageRelease).toEqual(["unconfirmed", "unconfirmed"]);
    expect(fixture.archive.mock.calls.map((call) => call[1].phase)).toEqual([
      "stage",
      "stage",
      "images",
    ]);
    expect(fixture.peakWorkers()).toBe(1);
    expect(fixture.workers()).toBe(0);
    expect(fixture.events.lastIndexOf("project")).toBeLessThan(
      fixture.events.indexOf("upload"),
    );
    expect(fixture.events.indexOf("upload")).toBeLessThan(
      fixture.events.indexOf("review"),
    );
    expect(fixture.events.indexOf("device-preferences")).toBeLessThan(
      fixture.events.indexOf("commit"),
    );
    expect(fixture.read).not.toHaveBeenCalled();
    expect(fixture.held.every((signal) => signal.aborted)).toBe(true);
  });
  it("renews all held stages while waiting for explicit choices and excludes overlapping runs", async () => {
    vi.useFakeTimers();
    const fixture = setup(),
      decision = deferred<unknown>(),
      choose = vi.fn(() => decision.promise);
    const running = fixture.controller.run(
      fixture.context,
      fixture.input,
      choose,
    );
    await vi.waitFor(() => expect(choose).toHaveBeenCalledOnce());
    expect(fixture.workers()).toBe(0);
    await expect(
      fixture.controller.run(fixture.context, fixture.input, choose),
    ).rejects.toMatchObject({ code: "retry_later" });
    await vi.advanceTimersByTimeAsync(900000);
    expect(
      fixture.stage.mock.calls.filter((call) => call[1].operation === "renew"),
    ).toHaveLength(4);
    decision.resolve(fixture.choices);
    await running;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("discards the whole unpublished group when the user cancels review", async () => {
    const fixture = setup();
    await expect(
      fixture.controller.run(fixture.context, fixture.input, async () => null),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(fixture.commit).not.toHaveBeenCalled();
    expect(fixture.leases.size).toBe(0);
    expect(fixture.held.every((signal) => signal.aborted)).toBe(true);
  });
  it("cleans every stage when a later archive fails after its rows finish", async () => {
    const fixture = setup(),
      choose = vi.fn();
    fixture.hooks.stageComplete = (index) => {
      if (index === 1) throw platformError("recovery_invalid");
    };
    await expect(
      fixture.controller.run(fixture.context, fixture.input, choose),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    expect(fixture.leases.size).toBe(0);
    expect(fixture.upload).not.toHaveBeenCalled();
    expect(fixture.commit).not.toHaveBeenCalled();
    expect(choose).not.toHaveBeenCalled();
    expect(fixture.workers()).toBe(0);
  });
  it("rejects duplicate sources before further row effects and disposes both admissions", async () => {
    const fixture = setup();
    fixture.manifests[1] = fixture.manifests[0]!;
    await expect(
      fixture.controller.run(
        fixture.context,
        fixture.input,
        async () => fixture.choices,
      ),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    expect(
      fixture.stage.mock.calls.filter((call) => call[1].operation === "append"),
    ).toHaveLength(2);
    expect(fixture.leases.size).toBe(0);
    expect(fixture.commit).not.toHaveBeenCalled();
  });
  it("preserves device choices independently and refuses adoption without a personal archive", async () => {
    const fixture = setup();
    const result = await fixture.controller.run(
      fixture.context,
      { ...fixture.input, files: [fixture.files[0]] },
      async () => ({ ...fixture.choices, device: "keep-current" }),
    );
    expect(result.devicePreferences).toBeNull();
    expect(result.summary.personalStageId).toBeNull();
    expect(fixture.archive).toHaveBeenCalledOnce();
    expect(fixture.upload).not.toHaveBeenCalled();
    const invalid = setup();
    await expect(
      invalid.controller.run(
        invalid.context,
        { ...invalid.input, files: [invalid.files[0]] },
        async () => invalid.choices,
      ),
    ).rejects.toMatchObject({ code: "recovery_invalid" });
    expect(invalid.commit).not.toHaveBeenCalled();
    expect(invalid.leases.size).toBe(0);
  });
  it("cancels waiting choices on sign-out and never submits their late answer", async () => {
    const fixture = setup(),
      decision = deferred<unknown>(),
      choose = vi.fn(() => decision.promise);
    const pending = fixture.controller.run(
        fixture.context,
        fixture.input,
        choose,
      ),
      failed = expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(choose).toHaveBeenCalledOnce());
    fixture.scope.clear();
    await failed;
    decision.resolve(fixture.choices);
    await Promise.resolve();
    expect(fixture.commit).not.toHaveBeenCalled();
    expect(fixture.held.every((signal) => signal.aborted)).toBe(true);
  });
  it("bounds a stalled image effect and observes its late reply without submitting", async () => {
    vi.useFakeTimers();
    const fixture = setup(),
      response = deferred<Awaited<ReturnType<typeof fixture.upload>>>();
    fixture.upload.mockImplementation(() => response.promise);
    const pending = fixture.controller.run(
        fixture.context,
        fixture.input,
        async () => fixture.choices,
      ),
      failed = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
    await vi.waitFor(() => expect(fixture.upload).toHaveBeenCalledOnce());
    const signal = fixture.upload.mock.calls[0]![3]!.signal!;
    await vi.advanceTimersByTimeAsync(10000);
    await failed;
    expect(signal.aborted).toBe(true);
    expect(fixture.leases.size).toBe(0);
    expect(fixture.commit).not.toHaveBeenCalled();
    response.resolve({
      stageId: id(1001),
      sourceObjectId: id(93),
      state: "image-verified",
      objectId: id(94),
      metadata: {
        mimeType: "image/png",
        byteSize: 3,
        sha256: "a".repeat(64),
        width: 1,
        height: 1,
      },
      leaseExpiresAt: new Date(Date.now() + 3600000).toISOString(),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["review", "device-preferences"] as const)(
    "rejects a mismatched %s before asking for choices",
    async (operation) => {
      const fixture = setup(),
        original = fixture.stage.getMockImplementation()!,
        choose = vi.fn();
      fixture.stage.mockImplementation(async (...args) => {
        const result = await original(...args);
        if (result.operation === "review" && operation === "review")
          return {
            ...result,
            validation: { ...result.validation, sourceRows: 5 },
          };
        if (
          result.operation === "device-preferences" &&
          operation === "device-preferences"
        )
          return { ...result, personalStageId: id(99) };
        return result;
      });
      await expect(
        fixture.controller.run(fixture.context, fixture.input, choose),
      ).rejects.toMatchObject({ code: "recovery_invalid" });
      expect(choose).not.toHaveBeenCalled();
      expect(fixture.commit).not.toHaveBeenCalled();
      expect(fixture.leases.size).toBe(0);
    },
  );
  it("refuses substituted image metadata and erases the received bytes", async () => {
    const fixture = setup(),
      original = fixture.upload.getMockImplementation()!,
      choose = vi.fn();
    let received: Uint8Array | undefined;
    fixture.hooks.image = (bytes) => {
      received = bytes;
    };
    fixture.upload.mockImplementation(async (...args) => {
      const result = await original(...args);
      return {
        ...result,
        metadata: { ...result.metadata, sha256: "f".repeat(64) },
      };
    });
    await expect(
      fixture.controller.run(fixture.context, fixture.input, choose),
    ).rejects.toMatchObject({ code: "invalid_image" });
    expect(received).toEqual(new Uint8Array(3));
    expect(choose).not.toHaveBeenCalled();
    expect(fixture.commit).not.toHaveBeenCalled();
    expect(fixture.leases.size).toBe(0);
  });
  it("ends the group when a renewal fails during review and ignores a late choice", async () => {
    vi.useFakeTimers();
    const fixture = setup(),
      original = fixture.stage.getMockImplementation()!,
      decision = deferred<unknown>(),
      choose = vi.fn(() => decision.promise);
    const pending = fixture.controller.run(
        fixture.context,
        fixture.input,
        choose,
      ),
      failed = expect(pending).rejects.toMatchObject({ code: "denied" });
    await vi.waitFor(() => expect(choose).toHaveBeenCalledOnce());
    fixture.stage.mockImplementation(async (...args) => {
      if (args[1].operation === "renew") throw platformError("denied");
      return original(...args);
    });
    await vi.advanceTimersByTimeAsync(900000);
    await failed;
    decision.resolve(fixture.choices);
    await vi.advanceTimersByTimeAsync(0);
    expect(fixture.commit).not.toHaveBeenCalled();
    expect(fixture.leases.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("preserves the request ID after an uncertain commit without claiming completion", async () => {
    vi.useFakeTimers();
    const fixture = setup(),
      response = deferred<Awaited<ReturnType<typeof fixture.commit>>>();
    fixture.commit.mockImplementation(() => response.promise);
    const pending = fixture.controller.run(
        fixture.context,
        fixture.input,
        async () => fixture.choices,
      ),
      failed = expect(pending).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
    await vi.waitFor(() => expect(fixture.commit).toHaveBeenCalledOnce());
    const request = fixture.commit.mock.calls[0]![1];
    await vi.advanceTimersByTimeAsync(10000);
    await failed;
    await expect(pending).rejects.toMatchObject({
      requestId: request.requestId,
    });
    response.resolve({ requestId: request.requestId, jobId: id(95) });
    await vi.advanceTimersByTimeAsync(0);
    expect(fixture.read).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does no work for invalid files or an already canceled request and permits a later run", async () => {
    const fixture = setup(),
      choose = vi.fn(async () => fixture.choices),
      cancelled = new AbortController();
    cancelled.abort();
    await expect(
      fixture.controller.run(
        fixture.context,
        { ...fixture.input, files: [] },
        choose,
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      fixture.controller.run(fixture.context, fixture.input, choose, {
        signal: cancelled.signal,
      }),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(fixture.archive).not.toHaveBeenCalled();
    expect(fixture.stage).not.toHaveBeenCalled();
    await fixture.controller.run(fixture.context, fixture.input, choose);
    expect(choose).toHaveBeenCalledOnce();
  });
});
