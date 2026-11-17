import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  hostedFunctionCatalog,
  createHostedFunctionManifest,
} from "../src/hosted-function-artifacts.js";
import {
  hostedFunctionRuntimePath as runtimePath,
  hostedFunctionRuntimePlaceholder as placeholder,
  createHostedFunctionRuntimeBuild as build,
  requireHostedFunctionRuntimeBinding as bind,
  hostedFunctionRuntimeObservation as observe,
  requireHostedFunctionRuntimeObservation as requireObservation,
} from "../src/hosted-function-runtime.js";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const sources = () =>
  Object.fromEntries(
    hostedFunctionCatalog.map(({ service }) => [
      service,
      `const fingerprint="${placeholder}";const service="${service}";`,
    ]),
  );
const projectReference = "abcdefghijklmnopqrst",
  functionId = "00000000-0000-4000-8000-000000000001",
  nonce = "00000000-0000-4000-8000-000000000002";
const environment = () => ({
  service: "images",
  fingerprint: "a".repeat(64),
  projectReference,
  deploymentId: `${projectReference}_${functionId}_3`,
});
it("seals one deterministic complete-set identity into every final upload artifact", () => {
  const input = sources(),
    result = build(input, hash);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.sources)).toBe(true);
  expect(Object.isFrozen(result.binding)).toBe(true);
  expect(result.binding.fingerprint).toBe(
    hash(JSON.stringify(createHostedFunctionManifest(input, hash))),
  );
  expect(result.binding.manifest).toEqual(
    createHostedFunctionManifest(result.sources, hash),
  );
  for (const { service } of hostedFunctionCatalog) {
    expect(result.sources[service]).toContain(result.binding.fingerprint);
    expect(result.sources[service]).not.toContain(placeholder);
  }
  expect(
    build(Object.fromEntries(Object.entries(input).reverse()), hash),
  ).toEqual(result);
  input.images += "changed";
  const changed = build(input, hash);
  expect(changed.binding.fingerprint).not.toBe(result.binding.fingerprint);
  expect(
    changed.binding.manifest.functions.every(
      (entry, index) =>
        entry.sha256 !== result.binding.manifest.functions[index]!.sha256,
    ),
  ).toBe(true);
});
it("refuses incomplete, corrupt or ambiguously marked build inputs and invalid digest output", () => {
  for (const input of [
    {},
    { ...sources(), extra: placeholder },
    { ...sources(), images: "missing" },
    { ...sources(), images: placeholder + placeholder },
    { ...sources(), images: placeholder + "\0" },
  ])
    expect(() => build(input, hash)).toThrow();
  expect(() => build(sources(), () => "invalid")).toThrow();
});
it("binds runtime expectations to the exact final manifest independent of artifact ordering", () => {
  const { binding } = build(sources(), hash);
  expect(
    bind(binding, {
      ...binding.manifest,
      functions: [...binding.manifest.functions].reverse(),
    }),
  ).toEqual(binding);
  for (const value of [
    { ...binding.manifest.functions[0]!, sha256: "f".repeat(64) },
    {
      ...binding.manifest.functions[0]!,
      byteSize: binding.manifest.functions[0]!.byteSize + 1,
    },
  ])
    expect(() =>
      bind(binding, {
        ...binding.manifest,
        functions: [value, ...binding.manifest.functions.slice(1)],
      }),
    ).toThrow("duplicate_request_mismatch");
});
it("captures only a strict provider deployment identity from the configured project and a request nonce", () => {
  const value = observe(environment(), nonce);
  expect(value).toEqual({
    format: 1,
    service: "images",
    fingerprint: "a".repeat(64),
    projectReference,
    functionId,
    version: 3,
    nonce,
  });
  expect(Object.isFrozen(value)).toBe(true);
  for (const input of [
    null,
    {},
    { ...environment(), fingerprint: placeholder },
    { ...environment(), deploymentId: undefined },
    { ...environment(), deploymentId: `${projectReference}_${functionId}_03` },
    {
      ...environment(),
      deploymentId: `${projectReference}_${functionId}_9007199254740992`,
    },
    {
      ...environment(),
      deploymentId: `${projectReference}_00000000-0000-0000-0000-00000000000z_3`,
    },
    { ...environment(), deploymentId: `abcdefghijklmnopqrsu_${functionId}_3` },
    { ...environment(), secretKey: "private" },
  ])
    expect(() => observe(input, nonce)).toThrow("capability_unavailable");
  expect(() => observe(environment(), "bad")).toThrow("invalid_input");
});
it("requires an exact fresh service, build, project, function, version and nonce match", () => {
  const value = observe(environment(), nonce);
  expect(requireObservation(value, value)).toEqual(value);
  for (const input of [null, {}, { ...value, secretKey: "private" }])
    expect(() => requireObservation(value, input)).toThrow(
      "capability_unavailable",
    );
  for (const difference of [
    { service: "job-dispatch" },
    { fingerprint: "b".repeat(64) },
    { projectReference: "abcdefghijklmnopqrsu" },
    { functionId: nonce },
    { version: 4 },
    { nonce: functionId },
  ])
    expect(() =>
      requireObservation(value, { ...value, ...difference }),
    ).toThrow("recovery_required");
});

it("constructs only catalog-owned runtime paths", () => {
  for (const { service, slug } of hostedFunctionCatalog)
    expect(runtimePath(service)).toBe(`/functions/v1/${slug}/__eb_runtime`);
  expect(() => runtimePath("../private")).toThrow();
});
