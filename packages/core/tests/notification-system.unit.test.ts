import { describe, expect, it } from "vitest";
import { requireSystemNotification } from "../src/notification-system.js";

describe("retained system notification text", () => {
  it.each([
    { version: 1 },
    { version: 1, title: "" },
    { version: 1, message: "" },
    { version: 1, title: "Synthetic update", message: "A retained message." },
    { version: 1, title: "  á🌲\n ", message: "\tRetained\r\ntext\t" },
    {
      version: 1,
      title: "<script>text only</script>",
      message: "https://example.invalid/",
    },
  ])(
    "retains optional, empty and literal text without normalization: %j",
    (input) => {
      const before = JSON.stringify(input);
      const output = requireSystemNotification(input);
      expect(output).toEqual(input);
      expect(output).not.toBe(input);
      expect(JSON.stringify(input)).toBe(before);
    },
  );
  it.each([
    null,
    undefined,
    false,
    1,
    "message",
    [],
    {},
    { version: 0 },
    { version: 2 },
    { version: "1" },
    { version: 1, title: null },
    { version: 1, message: null },
    { version: 1, title: {} },
    { version: 1, message: [] },
    { version: 1, actionUrl: "https://example.invalid/" },
    { version: 1, html: "<a href='https://example.invalid'>link</a>" },
    { version: 1, route: "/admin" },
    { version: 1, owner: true },
    { version: 1, title: "bad\0text" },
    { version: 1, message: "\ud800" },
    { version: 1, title: "\udc00" },
  ])("rejects malformed text, unknown actions and authority: %j", (input) => {
    expect(() => requireSystemNotification(input)).toThrow("invalid_input");
  });
});
