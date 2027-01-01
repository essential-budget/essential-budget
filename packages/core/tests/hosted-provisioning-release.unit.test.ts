import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  createHostedFunctionManifest,
  hostedFunctionCatalog,
} from "../src/hosted-function-artifacts.js";
import {
  createHostedFunctionRuntimeBuild,
  hostedFunctionRuntimePlaceholder as placeholder,
  requireHostedFunctionRuntimeBinding,
} from "../src/hosted-function-runtime.js";
import {
  createProvisioningRelease as create,
  requireProvisioningRelease as load,
} from "../src/hosted-provisioning-release.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const sql = [
  "CREATE TABLE public.release_probe (id integer);",
  "ALTER TABLE public.release_probe ADD COLUMN note text;",
];
function migrations(texts = sql) {
  const sources: Record<string, string> = {};
  const entries = texts.map((text, index) => {
    const id = String(index + 1).padStart(4, "0") + "_probe";
    const file = `supabase/migrations/${id}.sql`;
    sources[file] = text;
    return {
      id,
      scope: index === 0 ? "shared" : "hosted",
      file,
      sha256: hash(text),
    };
  });
  return {
    manifest: { format: 1, postgresMajor: 17, migrations: entries },
    sources,
  };
}
function functions(tag = "") {
  const built = createHostedFunctionRuntimeBuild(
    Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [
        service,
        `const fingerprint="${placeholder}";const service="${service}";${tag}`,
      ]),
    ),
    hash,
  );
  const sources: Record<string, string> = { ...built.sources };
  return { runtime: built.binding, sources };
}
const input = () => ({ migrations: migrations(), functions: functions() });
// The file a build writes: the record as serialized and read back, open to tampering.
type Stored = {
  format: number;
  buildId: string;
  note?: string;
  migrations: {
    manifest: Record<string, unknown>;
    sources: Record<string, string>;
  };
  functions?: {
    manifest: { functions: unknown[] };
    sources: Record<string, string>;
    runtime: { manifest: { functions: unknown[] } };
  };
};
const written = (value: unknown): Stored => {
  // JSON.parse returns an untyped value; the record it reads was just serialized from a release.
  const parsed: Stored = JSON.parse(JSON.stringify(value));
  return parsed;
};

it("derives one build ID from the content and returns the initializer's build shape", () => {
  const source = input(),
    before = structuredClone(source),
    release = create(source, hash);
  expect(release.buildId).toMatch(/^[a-f0-9]{64}$/);
  expect(source).toEqual(before);
  expect(release.migrations).toEqual(source.migrations);
  expect(release.functions.sources).toEqual(source.functions.sources);
  expect(release.functions.manifest).toEqual(source.functions.runtime.manifest);
  // The initializer's own check: the runtime binding describes exactly these artifacts.
  expect(
    requireHostedFunctionRuntimeBinding(
      release.functions.runtime,
      release.functions.manifest,
    ),
  ).toEqual(release.functions.runtime);
  for (const value of [
    release,
    release.migrations,
    release.migrations.sources,
    release.functions,
    release.functions.sources,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(create(input(), hash).buildId).toBe(release.buildId);
});

it("gives a different build ID to any changed migration or function byte, but not to source order", () => {
  const base = create(input(), hash).buildId;
  expect(
    create(
      {
        migrations: migrations([sql[0]!, sql[1]! + " "]),
        functions: functions(),
      },
      hash,
    ).buildId,
  ).not.toBe(base);
  expect(
    create({ migrations: migrations(), functions: functions("/*x*/") }, hash)
      .buildId,
  ).not.toBe(base);
  const reordered = input();
  reordered.functions.runtime = {
    ...reordered.functions.runtime,
    manifest: {
      ...reordered.functions.runtime.manifest,
      functions: [...reordered.functions.runtime.manifest.functions].reverse(),
    },
  };
  reordered.functions.sources = Object.fromEntries(
    Object.entries(reordered.functions.sources).reverse(),
  );
  reordered.migrations.sources = Object.fromEntries(
    Object.entries(reordered.migrations.sources).reverse(),
  );
  const release = create(reordered, hash);
  expect(release.buildId).toBe(base);
  expect(JSON.stringify(release)).toBe(JSON.stringify(create(input(), hash)));
  expect(release.functions.manifest.functions.map((f) => f.service)).toEqual(
    hostedFunctionCatalog.map(({ service }) => service),
  );
});

it("derives the build ID from exactly the documented identity", () => {
  const source = input(),
    release = create(source, hash),
    identity = JSON.stringify({
      postgresMajor: 17,
      migrations: source.migrations.manifest.migrations.map((m) => [
        m.id,
        m.scope,
        m.file,
        m.sha256,
      ]),
      fingerprint: source.functions.runtime.fingerprint,
      functions: hostedFunctionCatalog.map(({ service, slug, verifyJwt }) => {
        const entry = source.functions.runtime.manifest.functions.find(
          (value) => value.service === service,
        )!;
        return [service, slug, verifyJwt, entry.sha256, entry.byteSize];
      }),
    });
  expect(release.buildId).toBe(
    hash("essential-budget provisioning release 1\n" + identity),
  );
});

it("loads a wholly rebuilt file, but only under its own new build ID", () => {
  const original = create(input(), hash),
    rebuilt = written(
      create(
        {
          migrations: migrations([sql[0]!, "SELECT 2;"]),
          functions: functions(),
        },
        hash,
      ),
    );
  // Consistency is all a load can prove; the initializer then refuses records naming the original.
  expect(load(rebuilt, hash).buildId).not.toBe(original.buildId);
});

it("loads a written release only after rebuilding it to the same record", () => {
  const release = create(input(), hash);
  expect(load(written(release), hash)).toEqual(release);
});

const tampered: [string, (value: Stored) => unknown][] = [
  ["another build ID", (v) => ({ ...v, buildId: "b".repeat(64) })],
  ["an uppercase build ID", (v) => ({ ...v, buildId: "A".repeat(64) })],
  ["another format", (v) => ({ ...v, format: 2 })],
  ["an extra field", (v) => ({ ...v, note: "unreviewed" })],
  ["a missing part", (v) => ({ ...v, functions: undefined })],
  [
    "a changed migration source",
    (v) => {
      const value = structuredClone(v);
      value.migrations.sources["supabase/migrations/0001_probe.sql"] += " ";
      return value;
    },
  ],
  [
    "a changed function source",
    (v) => {
      const value = structuredClone(v);
      value.functions!.sources.images += " ";
      return value;
    },
  ],
  [
    "a function manifest that differs from the runtime binding",
    (v) => {
      const value = structuredClone(v);
      value.functions!.manifest.functions.reverse();
      return value;
    },
  ],
  [
    "a runtime binding in another order",
    (v) => {
      const value = structuredClone(v);
      value.functions!.runtime.manifest.functions.reverse();
      return value;
    },
  ],
  [
    "a migration manifest in another key order",
    (v) => {
      const value = structuredClone(v);
      const {
        format,
        postgresMajor,
        migrations: entries,
      } = value.migrations.manifest;
      value.migrations.manifest = {
        migrations: entries,
        postgresMajor,
        format,
      };
      return value;
    },
  ],
];
it.each(tampered)("refuses a loaded release with %s", (_name, change) => {
  const release = written(create(input(), hash));
  expect(() => load(change(release), hash)).toThrow("invalid_input");
});

const badBuilds: [string, () => unknown][] = [
  ["no input", () => null],
  [
    "a missing migration source",
    () => {
      const value = input();
      delete value.migrations.sources["supabase/migrations/0002_probe.sql"];
      return value;
    },
  ],
  [
    "an extra migration source",
    () => {
      const value = input();
      value.migrations.sources["supabase/migrations/0003_probe.sql"] =
        "SELECT 1;";
      return value;
    },
  ],
  [
    "a migration source under another name",
    () => {
      const value = input();
      const text =
        value.migrations.sources["supabase/migrations/0002_probe.sql"]!;
      delete value.migrations.sources["supabase/migrations/0002_probe.sql"];
      value.migrations.sources["supabase/migrations/0002_other.sql"] = text;
      return value;
    },
  ],
  [
    "a migration checksum that does not match",
    () => {
      const value = input();
      value.migrations.manifest.migrations[1]!.sha256 = "c".repeat(64);
      return value;
    },
  ],
  [
    "migrations out of order",
    () => {
      const value = input();
      value.migrations.manifest.migrations.reverse();
      return value;
    },
  ],
  [
    "a missing function source",
    () => {
      const value = input();
      delete value.functions.sources.images;
      return value;
    },
  ],
  [
    "an extra function source",
    () => {
      const value = input();
      value.functions.sources.unknown = "x";
      return value;
    },
  ],
  [
    "a function source that does not match its binding",
    () => {
      const value = input();
      value.functions.sources = functions("/*other*/").sources;
      return value;
    },
  ],
  [
    "a runtime fingerprint the sources were not sealed with",
    () => {
      const value = input();
      value.functions.runtime = {
        ...value.functions.runtime,
        fingerprint: "d".repeat(64),
      };
      return value;
    },
  ],
  [
    "sources consistently sealed with a fingerprint that is not their own",
    () => {
      const value = input(),
        sources = Object.fromEntries(
          Object.entries(value.functions.sources).map(([service, text]) => [
            service,
            text.replace(value.functions.runtime.fingerprint, "e".repeat(64)),
          ]),
        );
      value.functions = {
        sources,
        runtime: {
          format: 1,
          fingerprint: "e".repeat(64),
          manifest: createHostedFunctionManifest(sources, hash),
        },
      };
      return value;
    },
  ],
  [
    "unsealed sources with the fingerprint sealing would give them",
    () => {
      const value = input(),
        sources = Object.fromEntries(
          Object.entries(value.functions.sources).map(([service, text]) => [
            service,
            text.replace(value.functions.runtime.fingerprint, placeholder),
          ]),
        );
      value.functions = {
        sources,
        runtime: {
          format: 1,
          fingerprint: value.functions.runtime.fingerprint,
          manifest: createHostedFunctionManifest(sources, hash),
        },
      };
      return value;
    },
  ],
  [
    "a source carrying its fingerprint twice",
    () => {
      const value = input(),
        { fingerprint } = value.functions.runtime;
      value.functions.sources.images += `/*${fingerprint}*/`;
      value.functions.runtime = {
        ...value.functions.runtime,
        manifest: createHostedFunctionManifest(value.functions.sources, hash),
      };
      return value;
    },
  ],
  [
    "a function byte count that does not match",
    () => {
      const value = input(),
        manifest = value.functions.runtime.manifest;
      value.functions.runtime = {
        ...value.functions.runtime,
        manifest: {
          ...manifest,
          functions: manifest.functions.map((entry, index) =>
            index === 0 ? { ...entry, byteSize: entry.byteSize + 1 } : entry,
          ),
        },
      };
      return value;
    },
  ],
  [
    "a duplicated migration",
    () => {
      const value = input(),
        [first] = value.migrations.manifest.migrations;
      value.migrations.manifest.migrations.push({ ...first! });
      return value;
    },
  ],
  [
    "a malformed runtime binding",
    () => ({
      ...input(),
      functions: { ...functions(), runtime: { format: 1 } },
    }),
  ],
  [
    "a malformed migration manifest",
    () => ({
      ...input(),
      migrations: { ...migrations(), manifest: { format: 1 } },
    }),
  ],
];
it.each(badBuilds)("refuses to build a release from %s", (_name, make) => {
  expect(() => create(make(), hash)).toThrow("invalid_input");
});

it("reports a failing digest as an unusable release", () => {
  expect(() =>
    create(input(), () => {
      throw new Error("private digest failure");
    }),
  ).toThrow(/^invalid_input$/);
});
