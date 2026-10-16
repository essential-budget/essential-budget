# Provider wire contracts

Checked 2026-10-16 against the official sources below. This is G4's initial
feasibility contract for L12/L17-L20/L25, not a completed adapter or live
generation result. Phase 08 rechecks the selected model and API version, adds
provider-by-feature fixtures, and runs separately authorized live calls.

## Request and response boundaries

| Provider      | Structured request                                                                                                                                                 | Successful response boundary                                                                                                                    | Image capability                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI        | `POST /v1/responses`, bearer key, selected `model`, `input`, `text.format = {type: "json_schema", name, strict: true, schema}`; set `store: false`                 | Require completed response and completed message; inspect content blocks for refusal before parsing `output_text` JSON                          | Vision input and image generation are separate model capabilities; generation uses `POST /v1/images/generations` with explicit image model, prompt and `output_format: "png"` |
| Anthropic     | `POST /v1/messages`, `x-api-key`, supported `anthropic-version`, `model`, bounded `max_tokens`, `messages`, `output_config.format = {type: "json_schema", schema}` | Require normal completion; reject `stop_reason: "refusal"` and `"max_tokens"` even with HTTP 200; parse the expected text block                 | Image input uses image content blocks. The current model overview advertises text output, so binary image generation remains unavailable                                      |
| Google Gemini | Current Interactions API: selected `model`, `input`, `response_format = {type: "text", mime_type: "application/json", schema}`; `x-goog-api-key`, `store: false`   | Require `status: "completed"`; extract text from `steps` with `type: "model_output"`; reject missing/ambiguous output and validate decoded JSON | A selected image model returns image content with MIME type and encoded data; it is not a structured-data response                                                            |
| Ollama        | Local `POST /api/chat`, selected `model`, `messages`, `stream: false`, JSON Schema object in `format`                                                              | Require completed response and a normal stop; parse `message.content`, then validate it                                                         | Vision models accept images with structured output. Image generation stays unavailable: release 0.32.6 removed the earlier experiment                                         |

Sources: [OpenAI structured output](https://developers.openai.com/api/docs/guides/structured-outputs),
[Responses](https://developers.openai.com/api/reference/responses/overview),
[image generation](https://developers.openai.com/api/reference/resources/images/methods/generate),
[Anthropic structured output](https://platform.claude.com/docs/en/build-with-claude/structured-outputs),
[vision](https://platform.claude.com/docs/en/build-with-claude/vision),
[model overview](https://platform.claude.com/docs/en/models/overview),
[Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output),
[Interactions reference](https://ai.google.dev/api/interactions-api),
[image generation](https://ai.google.dev/gemini-api/docs/image-generation),
[Ollama structured output](https://docs.ollama.com/capabilities/structured-outputs),
[Ollama removal notice](https://github.com/ollama/ollama/releases/tag/v0.32.6).

The January Ollama image-generation announcement is historical evidence, not
current capability proof. The August 4 release removed that experiment; the
current [0.40.5 release](https://github.com/ollama/ollama/releases/tag/v0.40.5)
does not establish restored support. Do not enable image generation from an
`image` flag alone or recommend an obsolete runtime to make the feature work.

The Gemini reference exposes stable `v1` and beta `v1beta`; its examples still
use beta. Pin and verify the selected route during 08.1 instead of mixing
Interactions `steps` with older GenerateContent `candidates` envelopes. The
older API is a separately versioned adapter if retained, never an implicit
fallback. No request in this slice consumed paid inference.

Current [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) lists
image output without a free API tier. The current image guide uses JPEG
responses; do not infer transparent PNG support from an input-image MIME list
or a filename in an example. Verify output bytes for the selected model.

## Wire schema versus domain schema

OpenAI requires an object root, all properties required, nullable alternatives
for optional values, and `additionalProperties: false`. Its documented bounds
include ten nesting levels, 5,000 object properties, 1,000 enum values and
120,000 aggregate schema-string characters. Supported constraints vary for
fine-tuned models. Check refusal and incomplete status before domain parsing.
[Official subset](https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas).

Anthropic disallows recursive schemas and several numerical/string/array
constraints; objects require `additionalProperties: false`. It documents
24 optional parameters and 16 union-bearing parameters across strict schemas,
plus grammar complexity limits. It also warns that enum capitalization can
differ despite normal completion. Essential Budget will reject a domain enum
mismatch unless an explicit, tested normalization belongs to that domain.
[Official limitations](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).

Gemini documents basic types including null, object properties/required fields,
numeric bounds, enums, formats and array bounds, with complexity limits.
Ollama documents a schema object in `format`; the string `"json"` alone is not
L18 support. Do not infer support for every JSON Schema keyword from an example.
[Gemini subset](https://ai.google.dev/gemini-api/docs/structured-output#json-schema-support),
[Ollama schema mode](https://docs.ollama.com/capabilities/structured-outputs).

The new implementation owns stricter Zod schemas and infers their types.
Provider conversion must report unsupported constructs explicitly. Removing a
wire-only constraint requires retaining it in domain validation; it never
authorizes accepting unsafe integers, invalid dates, foreign resource IDs,
missing fields or unknown enums. A prompt requesting JSON does not replace
native schema enforcement. Required 08.1 fixtures cover nullable/optional
fields, additional properties, unions, references/recursion, bounds and invalid
schema rejection independently for each provider.

## Capability discovery and failure contract

Model enumeration identifies choices; capability evidence identifies usable
actions. Anthropic's current [Models API](https://platform.claude.com/docs/en/api/models)
provides capability metadata. Other listings may need official model metadata
and a bounded, separately authorized probe. Do not infer vision, structured
output or image generation from a model name, list membership or text-only
success. Keep provider/runtime/model/version and the verification date together;
unknown capability yields a visible disabled action with a settings link.

All adapters distinguish missing credentials, invalid credentials, denied
permission, rate limiting, network failure, provider failure, unsupported
capability/schema, refusal, truncation and invalid output. Bound time, body
size, retries and concurrent work. Do not retry a costly request automatically
when its outcome is uncertain. Do not expose provider error bodies containing
prompts, keys or user data. Cancellation and session changes invalidate results.

Transport authenticates the acting person and reads only that person's key.
Online desktop and web use Vault through the authorized platform worker; local
desktop uses native HTTP and OS secrets. Browser Ollama is the explicit local
exception under the [external capability contract](external-capabilities.md).
No provider key is delivered to browser storage or recovered from a backup.

For image results, bound decoding before allocation, verify actual signature,
MIME and dimensions, normalize to PNG, then enforce the stored 2 MB limit.
Transparency and resizing are explicit transforms. Reject absent/blocked image
content and unapproved URLs; do not forward credentials through redirects.
OpenAI's GPT Image response is base64 encoded; the legacy `response_format`
parameter is unsupported for those models. Transparency varies by model and
requires PNG/WebP where supported.
[Image request contract](https://developers.openai.com/api/reference/resources/images/methods/generate).

## Remaining evidence

Read-only reference inspection confirms text, image and PDF inputs,
schema-constrained generation, explicit completion reasons, and filtered or
empty-image failures as relevant parity boundaries. Its older SDK envelopes,
model constants, server credentials and commercial usage accounting are not
the new adapter contract. Phase 01 inventories every retained call and schema;
phase 08 preserves its behavior through the current provider transports.

The feature inventory and actual prompt/output schemas belong to G3 in phases
01/08. This document does not claim converter tests, current account/model
access, real inference, Ollama image HTTP interoperability or production
secret isolation. R10-R13, R21 and R29 remain pending in their owning phases.
