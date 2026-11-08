# Essential Budget

Essential Budget is an MIT-licensed personal budgeting application under migration, with an offline desktop mode and optional online groups backed by each group's own Supabase project. The repository currently runs a shared Ionic/React shell and verified feasibility fixtures. Budget features and a production release remain in development.

Start with the [migration checkpoint](docs/plans/migration/checkpoint.md), [product contract](docs/plans/migration/product-contract.md), and [engineering standards](docs/architecture/STANDARDS.md). The [engineering inventory](docs/contracts/engineering-inventory.md) records dependency choices, source ownership and verification scope.

Use Bun 1.3.13 and Node.js 22.22.3. Bun owns the workspaces and lockfile; Vite and Vitest run on Node. From the repository root:

```sh
bun install --frozen-lockfile
bun run build:web
bun run dev
```

The web development server binds to loopback. `apps/web` owns the shared UI; `apps/desktop` builds it for Tauri. Applications consume `packages/platform`; portable schemas and domain utilities belong in `packages/core`. The current shell has English/Spanish preferences, regional formatting and appearance settings. It does not yet accept financial data. Web manifest/service-worker artifacts are built, but registration and update UX remain later work.

The active priority is completing the website/PWA before resuming desktop work.
GCP is not required. `bun run check:web` builds only the browser and shared packages,
then runs static analysis, complete pure TypeScript coverage, platform integration,
components, disposable PostgreSQL and browser checks. Prepare Chromium and the pinned
PostgreSQL image below; this command does not need Rust, Tauri or a native package.
`bun run verify:web` adds the required mutation smoke, which remains deliberately
failing until its real browser/RPC journey is implemented. A passing foundation
check is not a completed feature or release gate. See the
[website/PWA track](docs/plans/migration/web-pwa-track.md).

The full local gate also requires Python 3.11 or newer, Docker, the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/), Rust 1.91.1 with Clippy/rustfmt, and the pinned LLVM coverage toolchain. Prepare test dependencies explicitly:

```sh
bun run setup:browser
rustup toolchain install 1.91.1 --profile minimal --component rustfmt --component clippy
rustup toolchain install nightly-2026-10-14 --profile minimal --component llvm-tools-preview
cargo fetch --manifest-path apps/desktop/src-tauri/Cargo.toml --locked
docker pull postgres@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826
bun run verify:foundation
bun run hooks:install
```

Linux browser preparation may additionally require `bun run --cwd apps/web prepare:browser --with-deps`. Preparation downloads tools and public dependencies. The validation gate itself uses local fixtures, denies external Node requests, builds native code offline, and never loads the hosted-validation handoff. Hosted/device probes remain separate opt-in commands. Integration tests create guarded disposable PostgreSQL containers with networking disabled; they require no account or existing application database.

`bun run verify` runs formatting, build, lint/styles, strict types, dependency/source inventories, unused-code analysis, per-file TypeScript and Rust coverage, native formatting/Clippy/build, component, database/process integration, network and browser checks. `bun run verify:foundation` additionally exercises rejection and cache-invalidation controls, sequentially. The installed pre-push hook invokes `verify`; CI runs the same gate implementations. Do not run temporary-source controls concurrently with edits or other builds. Portable coverage reports are written under `.reports/`; raw local logs and coverage stay ignored.

`bun run build` and `bun run verify` each advance `apps/web/version.json` once before task hashing. Preserve that change. Direct cache-control builds never advance it. `bun run verify:native` checks and builds the desktop executable; `bun run build:native` requests a release executable without installers. Packaged application lifecycle and release signing remain later gates.

`bun run check:hygiene` checks source privacy, retired identifiers, package identities and the complete lockfile license inventory offline. `verify` also scans built frontend text. After dependency changes, run `bun run licenses:refresh`; add `--online` only when explicitly acquiring missing public registry metadata. Review the resulting declarations and [hygiene/license contract](docs/contracts/repository-hygiene.md). Inventory completeness does not replace final redistribution notices or release artifact review.

`bun run test:e2e:smoke` deliberately fails until the actual database/platform create/rename/delete contract exists. It must join the local and release gates in phases 02/04; the current shell browser cases do not satisfy that requirement. See [workspace evidence](docs/plans/migration/evidence/01.1-workspace-gates.md) for actual results, limitations and open dependency/bundle findings.
