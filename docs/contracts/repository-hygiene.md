# Repository hygiene and dependency declarations

Status: implemented in slice 01.5. These gates protect the current source and
frontend and hosted Edge outputs. Historical commit metadata, native installers and final
redistribution notices remain publication gates in phases 13/14.

## Source and artifact boundaries

`bun run check:hygiene` enumerates tracked and nonignored untracked files,
including documentation, fixtures and configuration. `hygiene-policy.json`
defines precise token, private-key, password-URL, machine-path, attribution,
account-URL, retired-dependency and retired-feature checks. Retired branding is
represented by normalized fingerprints without recording private names.
Local Git identity values are compared in memory; they are never printed.
The checker does not load hosted credentials or the hosted-validation handoff.

Ordinary financial credit, technology subscription, model and planning words
remain valid. Product identifiers are scoped to implementation paths; retired
dependencies are checked in manifests and the lockfile. Unknown account URLs
are rejected. Reviewed upstream organization identifiers and one exact
date-format diagnostic URL are allowed by the policy. Five necessary upstream release-download URLs have exceptions bound to their
rule, relative path and exact line digest: the existing recovery CLI asset and
four AppImage output/runtime assets from verified upstream organizations. The
AppImage controls reject moved or changed URL lines. Missing, duplicate or
ambiguous exceptions fail.

Source symlinks and unreviewed binary/non-UTF-8 files fail. Four synthetic
desktop/probe PNG/ICO assets have exact SHA-256 review receipts; changed bytes
require review again. Both ICO files contain six PNG frames. All inspected
PNG streams contain only image-header, pixel-data and end chunks, with no
textual metadata. Visual inspection confirmed synthetic project glyphs.

`bun run check:hygiene-artifacts` scans paths and contents of both built
frontend directories and `packages/platform/edge/dist`, without inheriting source
exceptions. Missing outputs,
symlinks and binary artifacts fail this text gate. Native archives, screenshots,
logs, history and release payloads require their own artifact review. Pattern
checks supplement that review; they cannot prove the absence of every possible
secret or identify an unknown private name.

The desktop database package builder separately scans all native package files
with streaming private-path checks. It remaps Rust and C/C++ source paths before
compilation, verifies complete database manifests, and audits native signatures
and imports before and after bundling. Its macOS ARM debug package passes these
checks after D214's retained initial failure. Other production platforms and
final release artifacts remain pending. Generated PostgreSQL resources are
excluded from handwritten source/formatting enumeration, with integrity enforced
by their native resource policy and compiled package manifest digest.

## License inventory

The project retains its existing MIT license. All seven workspace/root package
manifests identify the project consistently, remain private and declare MIT.
The [MIT terms](https://opensource.org/license/mit) govern project code;
dependencies retain their own licenses.

`third-party-licenses.json` contains 1,267 unique locked name/version entries:
787 JavaScript packages and 480 Rust crates, including development, transitive
and optional platform entries. Each row records lock integrity, the upstream
license declaration and its metadata source. The phase 01.5 source baseline was 663 installed
package manifests, 123 registry metadata records and 433 checksum-verified
cached crate manifests. Phase 03.1 adds 47 reviewed TLS graph entries while
preserving every previously locked registry version/checksum. Phase 02.4 adds the pinned image decoder entry; the
platform reuses the existing Zod version. No author, customer or machine
identifier is included.

The offline check reconciles every row against `bun.lock` and all three Cargo locks,
rejecting missing, stale, duplicate, integrity-drifted or unresolved declarations.
`bun run licenses:refresh` reads installed manifests and verified cached crate
archives, retaining matching optional-package records. Explicit `--online`
permits bounded, redirect-denying requests to fixed public registry origins for
missing metadata. The refresh writes only after the entire inventory validates.
It does not install dependencies, contact hosted projects or grant permission
to redistribute a package.

Declarations include permissive, notice-bearing and reciprocal terms. Preserve
their upstream expressions, including legacy expressions, rather than
relabeling everything MIT. Phases 13/14 must reconcile actual distributed files,
license texts, notices, source obligations and platform components before
publication. This inventory is not that final legal or package review.

## Native and external inputs

| Input                                               | Current evidence and remaining distribution work                                                                                                                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 17.11                                    | Pinned source archives preserve COPYRIGHT; Windows 17.11-5 preparation retains server and third-party notices. Review every final platform payload against the [PostgreSQL license](https://www.postgresql.org/about/licence/) and bundled notices. |
| age CLI 1.3.2                                       | Pinned feasibility downloads preserve the upstream BSD-3-Clause LICENSE. The [upstream project](https://age-encryption.org/) and retained archive notice govern that binary; the Rust crate is separately represented in the Cargo inventory.       |
| Build and device tools                              | Pinned Bun, Node, Rust, Python and temporary device-host tools are acquisition/test inputs. Their presence does not imply product redistribution.                                                                                                   |
| Native platform libraries, WebView, fonts and icons | Exact packaged components, runtime redistribution and later asset catalogs remain phases 11/13/14 work. Current project glyphs have binary receipts.                                                                                                |

## Design and verification ownership

`scripts/policy/hygiene.ts` and `licenses.ts` hold pure input-driven policy,
covered by unit tests at per-file 100% statements/branches/functions/lines.
Filesystem, Git, subprocess and optional network operations stay in their
effect scripts. No new application dependency or platform bypass is introduced.

The same source and artifact checks run through local and CI aggregate commands.
Seventeen real rejection controls cover credentials in source and built hosted
artifacts, paths, retired identifiers,
provenance, account URLs, branding, package name/private flag, dependency removal,
stale exceptions, binary/encoding/symlink boundaries and license completeness,
integrity and unresolved terms. Controls restore original bytes in `finally`
and must run sequentially, without concurrent edits or builds.
