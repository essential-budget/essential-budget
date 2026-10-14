# Essential Budget

Essential Budget is a planned MIT-licensed personal budgeting application with an offline desktop mode and optional online groups backed by each group's own Supabase project.

This repository currently contains implementation plans and working agreements. It does not yet contain a runnable application or a production release.

Start with [the migration execution guide](docs/plans/migration/README.md). It links the product contract, acceptance matrix, and ordered implementation plans.

The intended clients are an Ionic React PWA and a Tauri desktop application. Financial values remain integer minor units, financial rules are enforced in PostgreSQL, and optional AI features use each person's own provider credentials.
