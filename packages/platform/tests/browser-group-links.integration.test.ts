import { describe, expect, it, vi } from "vitest";
import {
  createBrowserGroupLinks,
  captureBrowserGroupLinks,
} from "../src/browser-group-links.js";
import {
  connection,
  create,
  invitationId,
  other,
  receipt,
} from "./instance-admission-browser-fixture.js";
const invitation = {
  version: 1,
  connection,
  invitationId,
  token: create.token,
};
describe("transient browser group links", () => {
  it.each(["#join=malformed", "#connect=malformed"])(
    "clears %s before exposing incoming data",
    (hash) => {
      const replaceState = vi.fn();
      const href = "https://app.example.test/" + hash;
      const links = captureBrowserGroupLinks({
        location: { href, hash },
        history: { replaceState },
      });
      expect(replaceState).toHaveBeenCalledWith(null, "", "/groups");
      expect(links.getSnapshot().incoming).toBe(href);
      links.clearIncoming();
      expect(links.getSnapshot().incoming).toBeNull();
    },
  );
  it.each(["", "#section", "#join", "#Join=secret"])(
    "leaves unrelated fragments alone: %s",
    (hash) => {
      const replaceState = vi.fn();
      const links = captureBrowserGroupLinks({
        location: { href: "https://app.example.test/" + hash, hash },
        history: { replaceState },
      });
      expect(replaceState).not.toHaveBeenCalled();
      expect(links.getSnapshot()).toEqual({
        incoming: null,
        invitation: null,
        accepted: null,
      });
    },
  );
  it("sanitizes a failed history replacement before rendering the incoming link", () => {
    expect(() =>
      captureBrowserGroupLinks({
        location: {
          href: "https://app.example.test/#join=secret",
          hash: "#join=secret",
        },
        history: {
          replaceState() {
            throw new Error("secret");
          },
        },
      }),
    ).toThrow(expect.objectContaining({ code: "retry_later" }));
  });
  it("detaches the invitation, clears the inbox and accepts only a correlated receipt", () => {
    const links = createBrowserGroupLinks("private incoming URL"),
      input = { ...invitation, connection: { ...connection } };
    const selected = links.begin(input);
    input.token = "cd".repeat(32);
    input.connection.name = "Changed";
    expect(selected.token).toBe(create.token);
    expect(selected.connection.name).toBe(connection.name);
    expect(Object.isFrozen(selected.connection)).toBe(true);
    expect(links.getSnapshot().incoming).toBeNull();
    expect(() =>
      links.accept(selected, { ...receipt, invitationId: other }),
    ).toThrow();
    links.accept(selected, receipt);
    expect(links.getSnapshot().accepted).toEqual(receipt);
    expect(Object.isFrozen(links.getSnapshot().accepted)).toBe(true);
  });
  it("does not let old callbacks change a replacement or cancelled flow", () => {
    const links = createBrowserGroupLinks(),
      first = links.begin(invitation);
    const second = links.begin(invitation);
    expect(() => links.accept(first, receipt)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    links.clear();
    expect(() => links.accept(second, receipt)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    expect(links.getSnapshot()).toEqual({
      incoming: null,
      invitation: null,
      accepted: null,
    });
  });
  it("refuses untrusted authority and receipt data", () => {
    const links = createBrowserGroupLinks();
    expect(() => links.begin({ ...invitation, password: "private" })).toThrow();
    const selected = links.begin(invitation);
    expect(() =>
      links.accept(selected, { ...receipt, password: "private" }),
    ).toThrow();
    expect(links.getSnapshot().accepted).toBeNull();
  });
  it("clears all material and observers on disposal", () => {
    const links = createBrowserGroupLinks("incoming"),
      listener = vi.fn();
    const stop = links.subscribe(listener),
      selected = links.begin(invitation);
    links.accept(selected, receipt);
    links.dispose();
    expect(links.getSnapshot()).toEqual({
      incoming: null,
      invitation: null,
      accepted: null,
    });
    expect(listener).toHaveBeenCalledTimes(3);
    links.dispose();
    links.clear();
    links.clearIncoming();
    stop();
    links.subscribe(listener)();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(() => links.begin(invitation)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
    expect(() => links.accept(selected, receipt)).toThrow(
      expect.objectContaining({ code: "cancelled" }),
    );
  });
});
