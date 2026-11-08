# External capability boundaries

Checked 2026-10-16 for slice 00.5. This records feasibility findings and the
implementation obligations for phases 03, 08 and 11. It does not pass their
product or release gates.

## Browser loopback and native HTTP

Chrome gates public-site local-network requests behind permission in secure
contexts. This replaced the earlier Private Network Access approach; CORS
still applies. Newer implementations distinguish `loopback-network` from
`local-network`, retaining `local-network-access` as an older alias. Check the
actual implementation instead of relying on one historical browser version.
[Chrome permission guidance](https://developer.chrome.com/blog/local-network-access),
[current permission model](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Local_network_access).

Firefox's current official guidance describes desktop permission prompts
enabled by default from version 153. It does not establish behavior on every
supported phone or older release. WebKit's resolved mixed-content change
specifically concerns WKWebView embedders; it cannot establish that Safari's
public PWA can contact HTTP loopback.
[Firefox guidance](https://support.mozilla.org/en-US/kb/control-personal-device-local-network-permissions-firefox),
[WebKit change scope](https://bugs.webkit.org/show_bug.cgi?id=272461).

The separate [Safari loopback issue](https://bugs.webkit.org/show_bug.cgi?id=171934)
remains open. Keep web Ollama unavailable in Safari with a browser-support
reason and desktop/supported-browser guidance until actual supported-release
evidence establishes a change. A WKWebView fix does not remove that boundary.

The actual Chrome 155.0.8059.84 probe uses isolated browser contexts and real
loopback sockets. A test-only source address-space override simulates a public
origin. Grant plus matching CORS succeeds; denial sends no request; missing
CORS blocks the response despite a grant; changing permission restores access
in the same browser session. This is not a public HTTPS deployment, manual
permission prompt, Safari/Firefox, phone, Ollama-model or packaged Tauri proof.

Browser Ollama is a local-device capability: loopback on a phone refers to the
phone itself. Permit only the approved loopback host/port forms, reject URL
userinfo, redirects, arbitrary LAN/public targets and DNS aliases, and never
send cloud-provider keys. Probe on an explicit user action with bounded
timeout and cancellation. Ollama requires the actual application origin in
`OLLAMA_ORIGINS` when its defaults do not allow it; do not recommend a wildcard
or disabling browser security.
[Ollama origin configuration](https://docs.ollama.com/faq#how-can-i-allow-additional-web-origins-to-access-ollama).

Use supported permission queries opportunistically; an unsupported query is
not denial. When fetch hides whether failure came from CORS, local permission,
OS permission or reachability, show an honest combined connection/permission
error with settings and retry. Keep specific missing-model/capability and
explicitly denied states separate. Recompute after settings, permission and
session changes without reloading. All actions remain visible with the shared
disabled-state component and complete English/Spanish messages in phase 08.

Desktop requests use the native transport under `packages/platform`, including
HTTP to local Ollama; feature UI never calls an unrestricted native HTTP
plugin itself. The [Tauri HTTP plugin](https://v2.tauri.app/plugin/http-client/)
provides a native request path and permission scopes. Enforce destination,
redirect, secret-owner, response-size and timeout policies before invoking it.
Actual packaged/native transport and OS permission checks remain phase 03/08
work; the browser probe does not prove them.

## Native secrets

| Platform | Documented storage boundary                                                                             | Current evidence and required behavior                                                                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS    | [Keychain Services](https://developer.apple.com/documentation/security/keychain-services)               | Native synthetic probe passes create, duplicate refusal, replacement, byte readback, deletion and verified absence. Packaged application identity, prompts, lock/restart and user-isolation tests remain pending |
| Windows  | [Credential Manager](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credwritew) | Credentials belong to the current logon session; missing session is an error. Prove the supported interactive desktop session, persistence and deletion in phase 03                                              |
| Linux    | [Secret Service](https://specifications.freedesktop.org/secret-service/latest/)                         | D-Bus collections may be locked and require prompting. Detect unavailable service separately from locked, denied or failed access; test actual desktop services                                                  |

Namespace secrets by instance, acting identity, provider and purpose. A
different budget owner's key never supplies a missing personal key. Store and
return availability metadata to UI, never plaintext secrets. A local backup
contains neither provider keys nor SimpleFIN credentials. Independent recovery
of financial data remains the age/passphrase contract; restored integrations
require reconnection.

The approved Linux fallback applies only when Secret Service is unavailable
and the user accepts its disclosure. Use an owner-only directory/file outside
every backup root, atomic replacement, no symlink following and verified
ownership/mode. Do not silently select it after an unlock refusal or transient
failure. Later migration to Secret Service requires verified readback before
deleting the fallback. Windows/macOS failures do not authorize a persistent
plaintext fallback.

The no-paid-signing requirement makes macOS key access across application
updates a separate proof. Preserve the approved bounded update-handover design:
an owner-only temporary file outside backups, authenticated update ownership,
atomic import into the new build's Keychain item, verified readback, and removal.
Reconcile interrupted handover on the next launch without leaving a second
permanent secret store. A manual reinstall follows the OS authorization path.
The synthetic lifecycle probe does not test cross-build access or this
handover; packaged phase 03/13 evidence must establish both, including cleanup.

Tauri's [Stronghold plugin](https://v2.tauri.app/plugin/stronghold/) is an
encrypted vault with its own unlocking/key lifecycle; it is not evidence of
OS-keychain integration and does not replace L19. This slice adds no new
secret-storage dependency or recovery-key scheme.

## Font catalog and delivery

The [Google Fonts Developer API](https://developers.google.com/fonts/docs/developer_api)
provides catalog metadata and requires an API key. The [CSS2 API](https://developers.google.com/fonts/docs/css2)
serves selected families/styles using stylesheet requests. A public probe
retrieved CSS and a valid 2,984-byte font without a key; this proves that
delivery request, not catalog completeness, rendering or offline glyph coverage.

Use an explicitly versioned catalog metadata snapshot obtained through the
supported Developer API during authorized maintenance, with the font catalog
source and retrieval date. The release packages the
reviewed snapshot so ordinary builds and users need no API key. Web selection
uses CSS2 with validated family/style parameters; keep external requests and
their privacy consequences visible in setup documentation. Catalog refresh
failure must retain the last valid snapshot. Phase 11 must verify the full
supported catalog, quotas and actual browser rendering before shipping.

Read-only reference inspection establishes categorized curated choices,
case-insensitive search, full-catalog autocomplete, current custom selections,
actual-typeface previews and system fallback as retained behavior. Replace
server-backed catalog lookup with validated client metadata; preserve these
behaviors without its server cache. Validate names before CSS or URL use,
distinguish failed lookup from no matches, discard stale searches and allow
bounded retries after failed stylesheet loading. Phase 11 supplies the
translated UI and its regression tests.

Desktop bundles its curated fonts and script fallbacks before first launch;
it must not fetch them on demand. Preserve each redistributed font's license
and notices, check allowed redistribution/modification, and test the exact
bundled bytes offline. Google describes its catalog's open-source licensing
in the [font FAQ](https://developers.google.com/fonts/faq). A font family name
alone is not a license or glyph-coverage proof.

Fallbacks must cover Arabic, Hebrew, Cyrillic, Greek, Devanagari, Thai and CJK,
alongside English/Spanish. Theme references unavailable locally fall back
predictably with a translated notice. No font binaries or license review are
claimed shipped by this feasibility work; R30/R32 remain pending.

### Packaged local lifecycle continuation

The opt-in macOS lifecycle fixture uses the same pinned WebDriver already used
by the native feasibility harness. It drives the actual packaged WebView and OS
keychain through synthetic pre-reserved application scopes. Production packages
exclude the driver; default local gates do not load keychain test credentials.
See [packaged lifecycle evidence](../plans/migration/evidence/03.3-packaged-lifecycle.md)
for actual architecture/build results and remaining platform limits. This is
native integration evidence, not visual preservation of the original UI.
