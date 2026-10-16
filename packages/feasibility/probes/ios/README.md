# Physical Safari recovery fixture

This disposable XCTest app opens the shared Vite fixture in actual Safari. It uses the native Files picker to read back the exact uniquely named download. It is test tooling only; Essential Budget remains a PWA on phones and tablets. Product users need neither Xcode nor a mobile store account.

The tested build environment is Xcode 26.2. A free Personal Team can sign the fixture when Xcode has a valid development certificate and provisioned development device. Signing profiles, account state, device identifiers, cloud identifiers, and raw device logs remain in ignored private storage. Never commit the signed package or copy Xcode user state into this directory.

## Local controls and build

Run `bun run probe:ios-controls` on a Mac with Xcode selected. This credential-free command checks Objective-C formatting, compiles with warnings treated as errors, allocates a bounded 16 MiB native fixture, exercises ownership/cancellation cleanup, serves twelve simultaneous loopback responses, refuses traversal/method misuse, and tests export destination/redirect boundaries. Fifteen separate offline Python controls cover cloud ownership, completed-upload responses, bounded log retrieval, and retention after listing or collection failure. These are helper controls, not physical-device evidence.

Create a private JSON file in `.local` containing `teamId` and `deviceId` from the authorized signing configuration. It contains identifiers, not an account password or signing key. Then run:

```sh
python3 packages/feasibility/probes/ios/build.py \
  --signing-context .local/signing-context.json --scenario archive
```

Other scenario selections are `cancellation`, `pressure`, and `all`. The builder invokes the shared Vite build, copies only enumerated source/shared-project files, verifies effective document-sharing flags and signatures/profiles, selects tests in the generated manifest, checks ZIP integrity and private build paths, and prints a repository-relative package location. No simulator or device runtime is downloaded. Outputs and raw build logs stay under `.local/ios-public`.

## Authorized cloud execution

These commands require an explicitly authorized cloud project and an existing local Google sign-in. They can incur device, storage, and VM charges. Default tests never load that sign-in or reserve cloud resources. Select a device/OS from the current provider catalog; a passing older iPadOS version does not prove current-version release coverage.

```sh
python3 packages/feasibility/probes/ios/cloud.py \
  --project '<authorized-test-project>' \
  --package '.local/ios-public/<build>/SafariRecovery.zip' \
  --transport device-run --device iphonese3-26-3

python3 packages/feasibility/probes/ios/cloud.py \
  --project '<authorized-test-project>' \
  --package '.local/ios-public/<build>/SafariRecovery.zip' \
  --transport test-lab --device ipad10 --os 16.6
```

Each run creates a unique private bucket with uniform access, enforced public-access prevention, and no soft-delete retention. It records the authenticated submission identity, bounds the test and observation time, disables automatic retries, checks actual JUnit names/failures/skips, and independently lists buckets after guarded deletion. A lost submission response requires exact identity reconciliation; the controller retains uncertain resources instead of guessing ownership. Keep the private ledger and terminal result when a run fails. Logs above 20 MiB contribute only their final 8 MiB, fetched by exact object generation and validated byte range. An incomplete required diagnostic collection retains the private bucket for follow-up.

The archive scenario initializes two upload-only resumable sessions for fixed, create-only synthetic objects. Only those capabilities reach the private test manifest; cloud account credentials remain on the controlling host. The native helper accepts the exact HTTPS storage host, refuses redirects, streams the selected archive from a file, bounds the request, and checks the returned size. Completed sessions are accepted during cleanup only when their object identity, generation, and normalized size match the independent listing. Raw capabilities, manifests, signed packages, and result logs remain private.

Google's legacy iPad collector omitted application documents in several passing UI runs. The explicit upload handoff avoids that collection dependency. It does not replace Safari download, Files selection, native streamed readback, or browser staging cleanup. Archive bytes stay on the device and cloud hosts.

## Independent integrity and cleanup

After the controller has finished, run these commands sequentially using its printed private ledger:

```sh
python3 packages/feasibility/probes/ios/verify-cloud-archive.py \
  '.local/ios-cloud/<run>/ledger.json'
python3 packages/feasibility/probes/ios/cleanup-verified-bucket.py \
  '.local/ios-cloud/<run>/ledger.json'
```

The first command verifies exact bucket ownership and creates a disposable Linux verifier VM. The shared covered VM guard enforces identity, isolated networking, no service identity, and the two-hour deletion bound. The archive is downloaded by pinned object generation, compared with the native SHA-256 receipt, and checked by Python's independent ZIP reader for exact members, CRCs, and age headers. Credentials travel only through encrypted stdin; the near-1 GB artifact never returns to the development machine. The verifier independently confirms all five VM/network resource kinds absent. The final command requires the integrity proof and that absence receipt before deleting the exact source bucket and independently confirming its absence.

Do not run concurrent writers against one ledger. A failed upload or unknown cleanup status retains the bucket for diagnosis. Preserve failure evidence, reconcile the exact owned resources, and rerun the applicable complete scenario before claiming a full controller pass.

## Evidence boundaries

Generation cancellation and native save-prompt dismissal are separate assertions. A measured native copy already marked complete is not evidence of mid-copy cancellation. Pressure tests reserve real blocks in an exclusively owned application-support directory, verify capacity changes, and require browser refusal, no Save link, zero staging/marker, guarded release, and a successful 128 MiB retry. Local controls never fill the development drive. Both device families have completed preparation after an initial 700 MiB target. The fixture now targets 192 MiB on either family; actual allocation/capacity measurements and the strict refusal/recovery assertions determine the result. The tighter iPad experiment already passed; the tighter iPhone scenario subsequently passed, while a later iPad regression still allowed preparation. The shared fixture now verifies stored ZIP CRCs before offering a download. The final all-scenario package passes on both devices, including strict pressure refusal, cleanup and retry; both saved archives independently pass cloud SHA-256, ZIP CRC and age-header checks. All associated resources are independently absent. D090 retains the earlier unexplained pressure variation; a current pass does not establish its original cause.

Following [Apple’s hittability contract](https://developer.apple.com/documentation/xcuiautomation/xcuielement/ishittable), the harness waits for existence/enabled state and permits the native tap to scroll an offscreen control into view. Native Reserve/Release controls acknowledge actual UIKit handler entry. Browser actions likewise acknowledge actual DOM delivery. If a reported native tap has no acknowledgment, the harness permits one bounded tap at that same observed control's center and requires acknowledgment before continuing. This synchronization does not substitute for allocation, release, or browser recovery assertions.

Current passes, failures, source hashes, and remaining gates are recorded in the [slice evidence](../../../../docs/plans/migration/evidence/00.4-recovery-progress.md). Full product implementation, platform coverage, and CI enforcement remain assigned to their migration phases.

Official contracts: [Google XCTest packaging](https://firebase.google.com/docs/test-lab/ios/run-xctest), [Test Lab CLI](https://docs.cloud.google.com/sdk/gcloud/reference/beta/firebase/test/ios/run), [Device Run](https://docs.cloud.google.com/developer-device-platform/device-run/ios), [Cloud Storage resumable uploads](https://docs.cloud.google.com/storage/docs/performing-resumable-uploads), and [Apple document sharing](https://developer.apple.com/documentation/BundleResources/Information-Property-List/UIFileSharingEnabled).
