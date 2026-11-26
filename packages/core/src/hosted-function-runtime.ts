import { z } from "zod";
import { DomainError, uuidSchema } from "./primitives.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  hostedFunctionCatalog,
  hostedFunctionServiceSchema,
  hostedFunctionManifestSchema,
  createHostedFunctionManifest,
} from "./hosted-function-artifacts.js";

export const hostedFunctionRuntimePlaceholder =
  "__ESSENTIAL_BUDGET_FUNCTION_RUNTIME_SHA256__";
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const sourcesSchema = z
  .record(hostedFunctionServiceSchema, z.string().min(1))
  .readonly();
export const hostedFunctionRuntimeBindingSchema = z
  .strictObject({
    format: z.literal(1),
    fingerprint: digestSchema,
    manifest: hostedFunctionManifestSchema,
  })
  .readonly();
const bindingSchema = hostedFunctionRuntimeBindingSchema;
export type HostedFunctionRuntimeBinding = z.infer<typeof bindingSchema>;
export function hostedFunctionRuntimePath(serviceInput: unknown): string {
  const service = hostedFunctionServiceSchema.parse(serviceInput),
    definition = hostedFunctionCatalog.find(
      (entry) => entry.service === service,
    )!;
  return `/functions/v1/${definition.slug}/__eb_runtime`;
}
/** Hash the complete unsealed bundle set, then embed that identity and measure the final upload bytes. */
export function createHostedFunctionRuntimeBuild(
  input: unknown,
  sha256: (text: string) => string,
) {
  const sources = sourcesSchema.parse(input);
  for (const { service } of hostedFunctionCatalog) {
    if (sources[service].split(hostedFunctionRuntimePlaceholder).length !== 2)
      throw new DomainError("invalid_input");
  }
  const unsealed = createHostedFunctionManifest(sources, sha256),
    fingerprint = digestSchema.parse(sha256(JSON.stringify(unsealed))),
    sealed = sourcesSchema.parse(
      Object.fromEntries(
        hostedFunctionCatalog.map(({ service }) => [
          service,
          sources[service].replace(
            hostedFunctionRuntimePlaceholder,
            fingerprint,
          ),
        ]),
      ),
    ),
    binding = bindingSchema.parse({
      format: 1,
      fingerprint,
      manifest: createHostedFunctionManifest(sealed, sha256),
    });
  return Object.freeze({ sources: sealed, binding });
}
/** A runtime expectation must describe exactly the same final source artifacts as the setup original. */
export function requireHostedFunctionRuntimeBinding(
  input: unknown,
  manifestInput: unknown,
) {
  const binding = bindingSchema.parse(input),
    manifest = hostedFunctionManifestSchema.parse(manifestInput);
  for (const entry of manifest.functions) {
    const actual = binding.manifest.functions.find(
      (value) => value.service === entry.service,
    )!;
    if (entry.sha256 !== actual.sha256 || entry.byteSize !== actual.byteSize)
      throw new DomainError("duplicate_request_mismatch");
  }
  return binding;
}
const observationSchema = z
  .strictObject({
    format: z.literal(1),
    service: hostedFunctionServiceSchema,
    fingerprint: digestSchema,
    projectReference: hostedConnectionSchema.shape.projectReference,
    functionId: uuidSchema,
    version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    nonce: uuidSchema,
  })
  .readonly();
export type HostedFunctionRuntimeObservation = z.infer<
  typeof observationSchema
>;
const environmentSchema = observationSchema
  .unwrap()
  .omit({ format: true, functionId: true, version: true, nonce: true })
  .extend({
    deploymentId: z.string().regex(/^[a-z]{20}_[0-9a-f-]{36}_[1-9][0-9]*$/),
  });
/** The deployment identity is provider context, not a caller-controlled readiness flag. */
export function hostedFunctionRuntimeObservation(
  environment: unknown,
  nonce: unknown,
): HostedFunctionRuntimeObservation {
  const parsed = environmentSchema.safeParse(environment),
    request = uuidSchema.safeParse(nonce);
  if (!request.success) throw new DomainError("invalid_input");
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const [projectReference, functionId, version] =
      parsed.data.deploymentId.split("_"),
    value = observationSchema.safeParse({
      format: 1,
      service: parsed.data.service,
      fingerprint: parsed.data.fingerprint,
      projectReference,
      functionId,
      version: Number(version),
      nonce: request.data,
    });
  if (
    !value.success ||
    value.data.projectReference !== parsed.data.projectReference
  )
    throw new DomainError("capability_unavailable");
  return value.data;
}
/** Exact nonce/version/build correlation observes executing code; it does not authorize a setup mutation. */
export function requireHostedFunctionRuntimeObservation(
  expectedInput: unknown,
  input: unknown,
) {
  const expected = observationSchema.parse(expectedInput),
    observed = observationSchema.safeParse(input);
  if (!observed.success) throw new DomainError("capability_unavailable");
  if (JSON.stringify(expected) !== JSON.stringify(observed.data))
    throw new DomainError("recovery_required");
  return observed.data;
}
