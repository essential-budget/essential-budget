# Localization and shared UI

Slice 01.4 implements this foundation for the shared web and desktop frontend.
Authenticated bootstrap, persisted user settings in database adapters, financial
feature screens, and the complete device/browser matrix remain later-phase work.

Visual preservation is incomplete. The temporary home/preferences surfaces,
modal presentation and theme styles are foundation scaffolding, not a port of
the approved reference UI. D248 tracks their replacement with retained source
components and SASS. Keep the verified localization, cancellation and accessibly
named dialog behavior while restoring the original presentation. Foundation
tests and screenshots establish their stated functional scope only; they do
not establish original-UI fidelity.

## Translation ownership

`packages/core/src/catalogs.ts` owns English/Spanish common and error strings.
`settings-catalog.ts` owns the first feature namespace and has its own public
package export through core and platform. The root barrels do not import that
namespace. Vite emits a separate chunk, requested when preferences opens.

`apps/web/src/i18next.d.ts` defines typed namespaces/keys, strict key checks and
the supported string-key API. English keys are authoritative; Spanish uses a
mapped type with exactly those keys. Unit checks additionally require matching
interpolation tokens, nonempty strings and plural companions. Use i18next plural
selection, explicit interpolation parameters and React text rendering. Never
insert translated HTML. Generated financial samples must use these same typed
boundaries when implemented in phase 06.

Stable `DomainError` and `UiError` codes map to the error namespace. Unexpected
save failures display a translated generic message, never the raw exception.
`apps/web/src/domain-labels.ts` binds schedule facts and planner group/start dates
to a supplied fixed-language translator. It uses `DateUtils` for dates and
explicit language/format locales for weekday lists and numbers. Formatting
preferences are independent of interface language.

`scripts/check-localization.ts` applies the covered TypeScript syntax policy in
`scripts/policy/ui-strings.ts` to all production JSX. It rejects literal text and
visible-prop strings, including expression, conditional, concatenated, array and
template literals. Translation calls and non-visible attributes remain valid.
This static check supplements typed catalogs and behavioral review; it does not
prove that every value returned by an arbitrary helper is translated. Actual
negative controls introduce an untranslated prop and an invalid translation key
and require the corresponding local/CI gate to reject them.

## Session and storage lifecycle

Bootstrap creates one `createLocaleSession` before rendering, with a validated
`PreferenceStore`. `createPreferenceStore` is the platform storage boundary.
Its versioned key encodes both instance and user without delimiter collisions.
The current pre-authentication shell uses an explicit guest scope; later
bootstrap must dispose the old session and create a new scoped instance when
identity or instance changes. It must not reuse guest settings as another
user's authoritative settings. Local convenience preferences contain no
credentials or financial rows.

The persisted schema has interface language (`en`/`es`), independent regional
format (`en-US`/`es-ES`) and appearance (`system`/`light`/`dark`). Invalid or blocked
storage produces a translated notice and usable defaults. Browser language is
read once at session creation; unrelated renders do not reinitialize it. A
failed write restores the previous language/preferences. Concurrent writes,
aborted requests and disposed sessions cannot commit preferences. Feature
namespace requests are deduplicated, bounded to 15 seconds and retryable.
Disposal rejects pending work and late imports cannot attach resources.

There is no global mutable localization singleton. React receives the session
through `LocaleProvider`, observes its committed preference snapshot and updates
document language, direction and theme. Bootstrap captures the device timezone once and supplies it as explicit session
context. Session replacement discards the prior context; resume/timezone-change
coordination belongs to phase 04. Date-only preference examples use neither an
implicit timezone nor the device date.

## Navigation, dialogs and layout

`useNavigation` wraps the approved Ionic/React Router integration, preserves
search/hash, skips duplicate normalized routes, and provides push/replace/back
behavior with a home fallback. Its pure target policy rejects external and
ambiguous paths. All future feature navigation should use this boundary.

`StandardModalLayout` owns the Ionic header/content/footer structure, translated
actions, accessible dialog name, focus/dismissal lifecycle and inline recoverable
errors. The pinned Ionic modal copies its accessible label at creation; the
shared layout synchronizes that label on presentation and language changes.
Dirty close, Escape and backdrop actions use one discard decision. Save disables
fields/actions, prevents duplicate submissions and supplies an `AbortSignal`.
Timeout defaults to 15 seconds. Closing/unmounting aborts work and clears timers;
late completion cannot close a replacement dialog. Callers must propagate the
signal to cancellable effects and independently protect committed mutations
against unknown outcomes through the phase 04 mutation contract.

Ionic owns focus trapping and restoration. The discard prompt receives focus
when mounted and restores it when canceled. Browser tests locate the named
shadow dialog and interact with the host's slotted content. Presentation-event
synchronization, rather than a fixed delay, precedes layout screenshots.

SASS uses logical spacing and shared color variables. Device/light/dark
appearance, visible keyboard focus, 44-pixel controls and a full-width narrow
modal form the theme boundary. Bootstrap respects the device's reduced-motion
preference. The full custom theme/font implementation belongs to phase 11.

## Preview and verification boundary

Development URLs accept `localePreview=en-XA` for expanded text or
`localePreview=en-XB` for right-to-left inspection. Both preserve interpolation
tokens and include lazily loaded namespaces. Production ignores that parameter.
Missing-key diagnostics run only in development and include namespace/key, never
interpolated values. Pseudo-locales are testing aids, not additional supported
translations or claims of native-speaker review.

The real browser suite exercises both built frontend variants and a separate
development server for pseudo-locales and the modal failure fixture. The fixture
is outside production source and absent from build output. It supplies synthetic
failure, timeout, cancellation and unmount behavior without mocking Ionic.
Unit coverage, storage-boundary integration, React interaction and browser
evidence have separate owners. Passing browser checks do not establish packaged
desktop or full assistive-technology/device acceptance.
