# Essential Budget

Essential Budget is a planned MIT-licensed personal budgeting application with an offline desktop mode and optional online groups backed by each group's own Supabase project.

This repository currently contains implementation plans and working agreements. It does not yet contain a runnable application or a production release.

Start with [the migration execution guide](docs/plans/migration/README.md). It links the product contract, acceptance matrix, and ordered implementation plans.

The [engineering standards](docs/architecture/STANDARDS.md) require a Turborepo monorepo with Bun workspaces, Vite, Vitest, and the approved shared technologies. They define design principles, required utilities, pure-function unit coverage, and integration/end-to-end completion gates. Automated enforcement is part of foundation implementation and is not yet built.

The intended clients are an Ionic React PWA and a Tauri desktop application. Financial values remain integer minor units, financial rules are enforced in PostgreSQL, and optional AI features use each person's own provider credentials.
