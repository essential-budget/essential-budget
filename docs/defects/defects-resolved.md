# Resolved defects

## D001: workspace test runner assumed hoisted dependencies

Found during slice 00.1 verification on 2026-10-14. Unit and integration commands tried a root-relative Vitest entry point that did not exist under Bun's installed workspace layout, so no tests ran.

Fixed by invoking the workspace-resolved Vitest executable, which retains its supported Node runtime. Frozen-lockfile install, 21 unit cases, and 4 real database integration cases subsequently passed.

## D002: tmpfs container inspection rejected the owned target

Found during slice 00.1 verification on 2026-10-14. The initial guard expected `--tmpfs` to appear as a Docker `Mounts` entry; Docker reports it under `HostConfig.Tmpfs`. Setup and cleanup refused the newly created disposable container, leaving it running. No existing application data was targeted.

Fixed by checking the exact `HostConfig.Tmpfs` configuration and an empty `Mounts` list. The failed-probe target was independently identified and removed through the corrected guard. Unit rejection cases and the real integration suite passed, and no owned test containers remained.
