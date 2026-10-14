# Phase 08: Provider integrations and capability-driven features

Status: Planned. Requires phases 01-04 and the settings shell from phase 06.

Decisions: L12, L17-L20, L25, L36, L39, L46. Evidence: R10-R13, R21, R28-R29, R32; G3-G4; X4-X5, X13.

## Outcome

Users configure their own provider/model and use supported features with validated results, accurate disabled states, and no cross-user key use.

## Incremental slices

### 08.1 Wire contracts and schema conversion

Recheck official provider request formats for OpenAI, Anthropic, Gemini, and Ollama. Record model capability discovery, structured-output limits, image input/generation support, refusals, token limits, and error contracts. Do not hard-code old research as current capabilities.

Convert Zod output schemas to a supported native structured-output subset per provider, retaining stricter domain validation afterward. Test required/nullable fields, additional properties, unions, recursion, numeric/string limits, and unsupported keywords. Do not accept prompt-only JSON as structured-output support.

Image generation is a binary capability, not a JSON-shaped response. Validate image bytes and metadata separately; define original versus normalized stored images so resizing/background processing does not conflict with byte-equality tests.

### 08.2 Transport and personal secrets

Share request construction/parsing between Edge and desktop; isolate native/browser/server transports. Hosted calls look up the acting user's secret after authenticating and authorizing the operation. Never fall back to a budget owner's key. Online desktop uses the same Vault contract as web.

Local calls use protected native secrets and HTTP. Test the Linux fallback and migration to keychain. Browser Ollama is the sole local direct-call exception: capability-detect CORS/network permission support, explain denied permission, and show a supported-browser/desktop alternative where access is blocked. Limit web-local targets to the approved loopback behavior.

Model enumeration and credential tests must have bounded caches/timeouts and distinguish bad key, unavailable network, insufficient permission, provider failure, and unsupported capability. Do not promise zero-cost probes unless verified.

### 08.3 Settings and shared disabled state

Implement provider selection, model selection, key save/remove/test, capability descriptions, and current provider data-use disclosures. Keys never return in network responses or browser persistent storage. All entry points share a visible disabled state and actionable settings link.

Test no key, missing vision/generation capability, unreachable local provider, permission denial, loading/failure states, and enabling without reload. Preserve accessibility and English/Spanish copy.

### 08.4 Feature integration

Port budget generation, budget analysis/compare, theme colors, icon metadata, icon generation, receipt parsing, and front-of-package reading in bounded slices. Later feature phases own their screens, but every feature has contract fixtures here.

Send budget currency and user interface language where relevant. Keep printed receipt names as printed. Validate every result before persistence and reject unsupported amounts, dates, identifiers, or foreign resource references.

Long image/receipt work uses the durable job protocol. Test progress, priority over backfills, provider 429 backoff, uncertain completion, canceled requests, and authorization changes. Bound external calls; removed commercial quotas do not mean infinite retries.

## Gate

Provider-by-feature fixtures validate request shapes and response/error behavior. Key scans cover responses, persistent storage, logs, events, data folders, and backups. Shared-budget key isolation and disabled-state tests pass. Authorized live tests remain mandatory before stable release; record unavailable credentials honestly and do not incur unapproved paid usage.
