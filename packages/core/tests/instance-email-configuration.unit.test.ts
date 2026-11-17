import { expect, it } from "vitest";
import { DomainError } from "../src/primitives.js";
import {
  instanceEmailSettingsSchema,
  instanceEmailConfigurationSchema,
  instanceEmailConfigurationRequestSchema,
  instanceEmailConfigurationIntentSchema,
  instanceEmailConfigurationStatusSchema,
  instanceEmailConfigurationReceiptSchema,
  parseInstanceEmailConfigurationRequest,
  instanceEmailConfigurationIntent,
  matchesInstanceEmailConfigurationReceipt,
} from "../src/instance-email-configuration.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const configuration = {
  connectionId: id(1),
  groupName: "Synthetic group",
  appOrigin: "https://budget.example.invalid",
  provider: {
    provider: "resend",
    sender: "sender@example.invalid",
    apiKey: "re_synthetic-key",
  },
};
const command = {
  command: "instance-email.configure",
  requestId: id(2),
  expectedVersion: 0,
  configuration,
};
const disabled = {
  command: "instance-email.disable",
  requestId: id(3),
  expectedVersion: 1,
};
const settings = {
  connectionId: id(1),
  groupName: "Synthetic group",
  appOrigin: "https://budget.example.invalid",
  provider: {
    provider: "resend",
    sender: "sender@example.invalid",
    timeoutMs: 10000,
  },
};
const intent = { ...command, configuration: settings };
const committedAt = "2026-11-16T12:00:00.000Z";
const receipt = {
  ...intent,
  actorId: id(4),
  instanceId: id(5),
  version: 1,
  committedAt,
};
const disableReceipt = {
  ...disabled,
  actorId: id(4),
  instanceId: id(5),
  version: 2,
  configuration: null,
  committedAt,
};

it("separates transient settings from immutable secret-free configuration and disable intent", () => {
  const parsed = parseInstanceEmailConfigurationRequest(command);
  expect(parsed).toEqual({
    ...command,
    configuration: {
      ...configuration,
      provider: { ...configuration.provider, timeoutMs: 10000 },
    },
  });
  expect(instanceEmailConfigurationIntent(command)).toEqual(intent);
  expect(parseInstanceEmailConfigurationRequest(disabled)).toEqual(disabled);
  expect(instanceEmailConfigurationIntent(disabled)).toEqual(disabled);
  expect(Object.isFrozen(parsed)).toBe(true);
  if (parsed.command !== "instance-email.configure")
    throw new Error("Expected configuration");
  expect(Object.isFrozen(parsed.configuration)).toBe(true);
  expect(Object.isFrozen(parsed.configuration.provider)).toBe(true);
  expect(parsed.configuration).not.toBe(configuration);
  const original = instanceEmailConfigurationIntent(command);
  expect(Object.isFrozen(original)).toBe(true);
  if (original.command !== "instance-email.configure")
    throw new Error("Expected public configuration");
  expect(Object.isFrozen(original.configuration)).toBe(true);
  expect(Object.isFrozen(original.configuration.provider)).toBe(true);
  const smtp = {
    ...configuration,
    provider: {
      provider: "smtp",
      sender: "sender@example.invalid",
      host: "mail.example.invalid",
      port: 465,
      security: "tls",
      username: "private-user",
      password: "private-password",
    },
  };
  const publicSmtp = instanceEmailConfigurationIntent({
    ...command,
    configuration: smtp,
  });
  expect(JSON.stringify(publicSmtp)).not.toMatch(
    /private-user|private-password|username|password|apiKey|credentialDigest/,
  );
  expect(
    instanceEmailConfigurationIntentSchema.safeParse(command).success,
  ).toBe(false);
  expect(
    instanceEmailConfigurationIntentSchema.safeParse(publicSmtp).success,
  ).toBe(true);
});

it.each([
  null,
  {},
  { ...command, actorId: id(4) },
  { ...command, instanceId: id(5) },
  { ...command, expectedVersion: -1 },
  { ...command, expectedVersion: 1.5 },
  { ...command, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
  { ...command, expectedVersion: "0" },
  { ...command, requestId: "bad" },
  { ...disabled, configuration },
  { ...command, command: "instance-email.test" },
  { ...command, configuration: { ...configuration, secretKey: "private" } },
])(
  "rejects malformed commands and caller-selected authority with sanitized errors (%#)",
  (value) => {
    expect(
      instanceEmailConfigurationRequestSchema.safeParse(value).success,
    ).toBe(false);
    expect(() => parseInstanceEmailConfigurationRequest(value)).toThrow(
      DomainError,
    );
    expect(() => instanceEmailConfigurationIntent(value)).toThrow(
      "invalid_input",
    );
  },
);

it.each([
  { groupName: "" },
  { groupName: " " },
  { groupName: "a".repeat(121) },
  { groupName: "group\nBcc" },
  { groupName: "group\u202Ename" },
  { connectionId: "bad" },
  { appOrigin: "http://localhost" },
  { appOrigin: "http://budget.example.invalid" },
  { appOrigin: "HTTPS://budget.example.invalid" },
  { appOrigin: "https://" },
  { appOrigin: "https://user:password@budget.example.invalid" },
  { appOrigin: "https://budget.example.invalid/" },
  { appOrigin: "https://budget.example.invalid/path" },
  { appOrigin: "https://budget.example.invalid?x=1" },
  { appOrigin: "https://budget.example.invalid#connect=x" },
  { appOrigin: "https://" + "x".repeat(2048) },
])(
  "refuses unreviewable message metadata and noncanonical or unsafe link origins (%#)",
  (patch) => {
    expect(
      instanceEmailConfigurationSchema.safeParse({ ...configuration, ...patch })
        .success,
    ).toBe(false);
    expect(
      instanceEmailSettingsSchema.safeParse({ ...settings, ...patch }).success,
    ).toBe(false);
  },
);

it("normalizes group-name spacing while preserving canonical public origin and protected provider rules", () => {
  expect(
    instanceEmailConfigurationSchema.parse({
      ...configuration,
      groupName: " Synthetic group ",
    }).groupName,
  ).toBe("Synthetic group");
  expect(
    instanceEmailSettingsSchema.parse({
      ...settings,
      appOrigin: "https://budget.example.invalid:8443",
    }).appOrigin,
  ).toBe("https://budget.example.invalid:8443");
  expect(
    instanceEmailConfigurationRequestSchema.safeParse({
      ...command,
      expectedVersion: Number.MAX_SAFE_INTEGER,
    }).success,
  ).toBe(true);
});

it("distinguishes deployment defaults, absent configuration and an explicit versioned disable", () => {
  const identity = { actorId: id(4), instanceId: id(5) };
  for (const state of [
    {
      ...identity,
      version: 0,
      source: "none",
      configuration: null,
      updatedAt: null,
    },
    {
      ...identity,
      version: 0,
      source: "deployment",
      configuration: settings,
      updatedAt: null,
    },
    {
      ...identity,
      version: 1,
      source: "instance",
      configuration: settings,
      updatedAt: committedAt,
    },
    {
      ...identity,
      version: 2,
      source: "instance",
      configuration: null,
      updatedAt: committedAt,
    },
  ])
    expect(instanceEmailConfigurationStatusSchema.parse(state)).toEqual(state);
  const base = {
    ...identity,
    version: 0,
    source: "none",
    configuration: null,
    updatedAt: null,
  };
  for (const patch of [
    { updatedAt: committedAt },
    { source: "instance" },
    { source: "deployment" },
    { configuration: settings },
    { version: 1 },
    { version: 1, updatedAt: committedAt },
    { version: 1, source: "instance" },
    {
      version: 1,
      source: "deployment",
      configuration: settings,
      updatedAt: committedAt,
    },
    { version: -1 },
    { actorId: "bad" },
    { updatedAt: "2026-11-16" },
    { vaultId: id(6) },
  ])
    expect(
      instanceEmailConfigurationStatusSchema.safeParse({ ...base, ...patch })
        .success,
    ).toBe(false);
});

it("correlates exact actor, instance, command, original version and public settings without applying current state", () => {
  expect(instanceEmailConfigurationReceiptSchema.parse(receipt)).toEqual(
    receipt,
  );
  expect(instanceEmailConfigurationReceiptSchema.parse(disableReceipt)).toEqual(
    disableReceipt,
  );
  expect(
    matchesInstanceEmailConfigurationReceipt(intent, receipt, id(4), id(5)),
  ).toBe(true);
  expect(
    matchesInstanceEmailConfigurationReceipt(
      disabled,
      disableReceipt,
      id(4),
      id(5),
    ),
  ).toBe(true);
  for (const patch of [
    { requestId: id(8) },
    { actorId: id(8) },
    { instanceId: id(8) },
    { expectedVersion: 1, version: 2 },
    { command: "instance-email.disable", configuration: null },
    { configuration: { ...settings, groupName: "Another group" } },
    {
      configuration: {
        ...settings,
        appOrigin: "https://other.example.invalid",
      },
    },
    {
      configuration: {
        ...settings,
        provider: { ...settings.provider, sender: "other@example.invalid" },
      },
    },
  ])
    expect(
      matchesInstanceEmailConfigurationReceipt(
        intent,
        { ...receipt, ...patch },
        id(4),
        id(5),
      ),
    ).toBe(false);
  for (const [input, output, actor, instance] of [
    [null, receipt, id(4), id(5)],
    [intent, null, id(4), id(5)],
    [intent, receipt, "bad", id(5)],
    [intent, receipt, id(4), "bad"],
    [command, receipt, id(4), id(5)],
  ])
    expect(
      matchesInstanceEmailConfigurationReceipt(input, output, actor, instance),
    ).toBe(false);
});

it("rejects impossible and secret-bearing receipts including unsafe version transitions", () => {
  for (const patch of [
    { version: 0 },
    { version: 2 },
    {
      expectedVersion: Number.MAX_SAFE_INTEGER,
      version: Number.MAX_SAFE_INTEGER,
    },
    { configuration: null },
    { command: "instance-email.disable" },
    { committedAt: "2026-11-16" },
    { configuration: { ...settings, provider: configuration.provider } },
    { credentialDigest: "a".repeat(64) },
  ])
    expect(
      instanceEmailConfigurationReceiptSchema.safeParse({
        ...receipt,
        ...patch,
      }).success,
    ).toBe(false);
  expect(
    instanceEmailConfigurationReceiptSchema.safeParse({
      ...receipt,
      expectedVersion: Number.MAX_SAFE_INTEGER - 1,
      version: Number.MAX_SAFE_INTEGER,
    }).success,
  ).toBe(true);
  expect(
    matchesInstanceEmailConfigurationReceipt(
      { ...intent, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
      {
        ...receipt,
        expectedVersion: Number.MAX_SAFE_INTEGER - 1,
        version: Number.MAX_SAFE_INTEGER,
      },
      id(4),
      id(5),
    ),
  ).toBe(true);
});

it("separates frozen status and original reads from transient writes", async () => {
  const {
    parseInstanceEmailConfigurationOperation: parse,
    parseInstanceEmailConfigurationIntent: original,
  } = await import("../src/instance-email-configuration.js");
  expect(parse(command)).toEqual(
    parseInstanceEmailConfigurationRequest(command),
  );
  expect(parse(disabled)).toEqual(disabled);
  const status = parse({ command: "instance-email.status" });
  expect(status).toEqual({ command: "instance-email.status" });
  expect(Object.isFrozen(status)).toBe(true);
  const read = parse({ command: "instance-email.read", intent });
  expect(read).toEqual({ command: "instance-email.read", intent });
  expect(Object.isFrozen(read)).toBe(true);
  if (
    read.command !== "instance-email.read" ||
    read.intent.command !== "instance-email.configure"
  )
    throw new Error("Expected public read");
  for (const value of [
    read.intent,
    read.intent.configuration,
    read.intent.configuration.provider,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(read.intent.configuration).not.toBe(intent.configuration);
  expect(original(disabled)).toEqual(disabled);
  expect(Object.isFrozen(original(disabled))).toBe(true);
  for (const bad of [
    null,
    { command: "instance-email.status", actorId: id(4) },
    { command: "instance-email.read", intent: command },
    { command: "instance-email.read" },
    { command: "instance-email.send" },
  ])
    expect(() => parse(bad)).toThrow("invalid_input");
  expect(() => original(command)).toThrow("invalid_input");
});

it("parses detached public status and receipts with frozen nested settings and sanitized failures", async () => {
  const {
    parseInstanceEmailConfigurationStatus: parseStatus,
    parseInstanceEmailConfigurationReceipt: parseReceipt,
  } = await import("../src/instance-email-configuration.js");
  const status = {
    actorId: id(4),
    instanceId: id(5),
    version: 1,
    source: "instance",
    configuration: structuredClone(settings),
    updatedAt: committedAt,
  };
  const actual = parseStatus(status),
    confirmed = parseReceipt(receipt);
  expect(actual).toEqual(status);
  expect(confirmed).toEqual(receipt);
  for (const parsed of [actual, confirmed]) {
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.configuration)).toBe(true);
    expect(Object.isFrozen(parsed.configuration!.provider)).toBe(true);
  }
  status.configuration.provider.sender = "changed@example.invalid";
  expect(actual.configuration!.provider.sender).toBe(settings.provider.sender);
  expect(
    parseStatus({ ...status, configuration: null }).configuration,
  ).toBeNull();
  expect(parseReceipt(disableReceipt)).toEqual(disableReceipt);
  for (const parse of [parseStatus, parseReceipt]) {
    for (const input of [
      null,
      {},
      { ...status, apiKey: "re_private" },
      { ...receipt, password: "private-password" },
    ]) {
      try {
        parse(input);
        throw new Error("Accepted private or invalid input");
      } catch (error) {
        expect(error).toBeInstanceOf(DomainError);
        expect(String(error)).toBe("DomainError: invalid_input");
      }
    }
  }
});
