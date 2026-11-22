import { expect, it } from "vitest";
import { instanceEmailConfigurationIntent } from "../src/instance-email-configuration.js";
import {
  parseInstanceEmailConfigurationRecord as parse,
  mergeInstanceEmailConfigurationRecords as merge,
  instanceEmailConfigurationRecordKey as key,
} from "../src/instance-email-configuration-recovery.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = {
  projectReference: "a".repeat(20),
  instanceId: id(1),
  actorId: id(2),
};
const command = {
  command: "instance-email.configure",
  requestId: id(3),
  expectedVersion: 0,
  configuration: {
    connectionId: id(4),
    groupName: "Synthetic group",
    appOrigin: "https://budget.example.test",
    provider: {
      provider: "smtp",
      host: "mail.example.test",
      port: 465,
      security: "tls",
      sender: "sender@example.test",
      username: "synthetic-user",
      password: "synthetic-password",
    },
  },
};
const intent = instanceEmailConfigurationIntent(command);
if (intent.command !== "instance-email.configure")
  throw new Error("Expected configure");
const receipt = {
  ...intent,
  actorId: scope.actorId,
  instanceId: scope.instanceId,
  version: 1,
  committedAt: "2026-11-16T12:00:00.000Z",
};
const original = { version: 1, scope, intent, receipt: null },
  observed = { ...original, receipt };
it("stores only frozen detached public settings and historical results", () => {
  const input = structuredClone(observed),
    record = parse(input);
  expect(record).toEqual(observed);
  for (const part of [
    record,
    record.scope,
    record.intent,
    record.receipt,
    record.receipt!.configuration,
    record.receipt!.configuration!.provider,
  ])
    expect(Object.isFrozen(part)).toBe(true);
  expect(record.intent).not.toBe(input.intent);
  expect(record.receipt).not.toBe(input.receipt);
  input.receipt.configuration.provider.sender = "changed@example.test";
  expect(record.receipt!.configuration!.provider.sender).toBe(
    "sender@example.test",
  );
  expect(JSON.stringify(record)).not.toMatch(
    /username|password|synthetic-user|synthetic-password|credentialDigest|vault/i,
  );
  expect(parse(original).receipt).toBeNull();
  expect(key(original)).toBe(id(3) + ":intent");
  expect(key(observed)).toBe(id(3) + ":receipt");
});
it("preserves a committed original across stale and duplicate observations", () => {
  expect(merge(original, original)).toEqual(original);
  expect(merge(original, observed)).toEqual(observed);
  expect(merge(observed, original)).toEqual(observed);
  expect(merge(observed, observed)).toEqual(observed);
  expect(() =>
    merge(observed, {
      ...observed,
      receipt: { ...receipt, committedAt: "2026-11-16T12:00:01.000Z" },
    }),
  ).toThrow("invalid_input");
});
it("keeps disable originals distinct from configuring empty provider data", () => {
  const intent = {
    command: "instance-email.disable",
    requestId: id(3),
    expectedVersion: 7,
  };
  const original = { version: 1, scope, intent, receipt: null };
  const receipt = {
    ...intent,
    actorId: scope.actorId,
    instanceId: scope.instanceId,
    version: 8,
    configuration: null,
    committedAt: "2026-11-16T12:00:00.000Z",
  };
  expect(merge(original, { ...original, receipt })).toEqual({
    ...original,
    receipt,
  });
  expect(key({ ...original, receipt })).toBe(id(3) + ":receipt");
});
it.each([
  { ...original, scope: { ...scope, actorId: id(9) } },
  { ...original, scope: { ...scope, instanceId: id(9) } },
  { ...original, scope: { ...scope, projectReference: "b".repeat(20) } },
  { ...original, intent: { ...intent, requestId: id(9) } },
  { ...original, intent: { ...intent, expectedVersion: 1 } },
  {
    ...original,
    intent: {
      ...intent,
      configuration: { ...intent.configuration, groupName: "Changed" },
    },
  },
])("refuses a different original or owner (%#)", (value) => {
  expect(() => merge(original, value)).toThrow("duplicate_request_mismatch");
});
it.each([
  null,
  {},
  { ...original, version: 2 },
  { ...original, scope: { ...scope, sessionId: id(9) } },
  { ...original, intent: command },
  { ...original, credentials: command.configuration.provider },
  { ...original, intent: { ...intent, credentialDigest: "ab".repeat(32) } },
  { ...observed, receipt: { ...receipt, apiKey: "re_private" } },
  { ...observed, receipt: { ...receipt, actorId: id(9) } },
  { ...observed, receipt: { ...receipt, instanceId: id(9) } },
  { ...observed, receipt: { ...receipt, requestId: id(9) } },
  {
    ...observed,
    receipt: { ...receipt, configuration: command.configuration },
  },
  {
    ...observed,
    receipt: {
      ...receipt,
      configuration: { ...intent.configuration, groupName: "Changed" },
    },
  },
])(
  "refuses malformed, private or uncorrelated recovery without retaining diagnostics (%#)",
  (value) => {
    expect(() => parse(value)).toThrow("invalid_input");
    expect(() => key(value)).toThrow("invalid_input");
  },
);
