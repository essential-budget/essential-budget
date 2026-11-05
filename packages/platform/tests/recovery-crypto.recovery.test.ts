import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { arch, platform, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  decodeRecoveryIdentity,
  type RecoveryKeyMaterial,
} from "@essential-budget/core/recovery-keys";
import { executeRecoveryCrypto } from "../src/recovery-crypto.js";
import { encryptPortableBytes } from "../src/portable-encryption.js";

// Opt-in standalone compatibility proof. Default integration does not acquire
// binaries, load hosted credentials, or require any cloud service.
const repository = fileURLToPath(new URL("../../../", import.meta.url));
const target = `${platform() === "darwin" ? "darwin" : "linux"}-${arch() === "x64" ? "amd64" : "arm64"}`;
const binary = join(repository, ".local/age/1.3.2", target, "age");
const driver = join(repository, "packages/feasibility/tests/age-cli-pty.py");
const passphrase = "  synthetic creek maple moon lantern  ";
const plaintext =
  "Synthetic portable recovery after discarding the original Worker.\n";
let directory: string;
let material: RecoveryKeyMaterial;

beforeAll(async () => {
  const version = spawnSync(binary, ["--version"], {
    encoding: "utf8",
    timeout: 10000,
  });
  expect(
    version.status,
    "Prepare the pinned standalone age CLI before this opt-in check",
  ).toBe(0);
  expect(version.stdout.trim()).toBe("v1.3.2");
  directory = await mkdtemp(join(tmpdir(), "eb-recovery-key-"));
  const reply = await executeRecoveryCrypto({
    requestId: "00000000-0000-4000-8000-000000000001",
    operation: "prepare",
    input: {
      passphrase,
      confirmation: passphrase,
      independentRecoveryConfirmed: true,
    },
  });
  if (reply.state !== "prepared")
    throw new Error("Synthetic recovery enrollment failed");
  material = reply.material;
  await writeFile(
    join(directory, "key.age"),
    decodeRecoveryIdentity(material.encryptedIdentity),
    { mode: 0o600 },
  );
  const encrypted = spawnSync(
    binary,
    ["--encrypt", "--recipient", material.recipient],
    { input: plaintext, timeout: 10000 },
  );
  expect(encrypted.status).toBe(0);
  await writeFile(join(directory, "archive.age"), encrypted.stdout, {
    mode: 0o600,
  });
});
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

it("recovers CLI ciphertext using only the production key.age and exact passphrase", async () => {
  const result = spawnSync("python3", [driver], {
    input: JSON.stringify({
      binary,
      identity: join(directory, "key.age"),
      input: join(directory, "archive.age"),
      output: join(directory, "recovered.bin"),
      passphrase,
    }),
    encoding: "utf8",
    timeout: 70000,
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    exit_code: 0,
    passphrase_prompts: 1,
  });
  expect(await readFile(join(directory, "recovered.bin"), "utf8")).toBe(
    plaintext,
  );
});

it("does not recover the same set with a wrong passphrase or trimmed secret", () => {
  for (const [index, wrong] of ["wrong", passphrase.trim()].entries()) {
    const result = spawnSync("python3", [driver], {
      input: JSON.stringify({
        binary,
        identity: join(directory, "key.age"),
        input: join(directory, "archive.age"),
        output: join(directory, `refused-${index}.bin`),
        passphrase: wrong,
      }),
      encoding: "utf8",
      timeout: 70000,
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      exit_code: 1,
      passphrase_prompts: 1,
    });
  }
});

it("recovers a maximum-size production part through the independent CLI and rejects altered ciphertext", async () => {
  const bytes = Uint8Array.from(
    { length: 4 * 1024 * 1024 },
    (_, index) => index % 251,
  );
  const encrypted = await encryptPortableBytes({
    recipient: material.recipient,
    plaintext: bytes,
  });
  await writeFile(join(directory, "part.age"), encrypted.ciphertext, {
    mode: 0o600,
  });
  const recover = (input: string, output: string) =>
    spawnSync("python3", [driver], {
      input: JSON.stringify({
        binary,
        identity: join(directory, "key.age"),
        input: join(directory, input),
        output: join(directory, output),
        passphrase,
      }),
      encoding: "utf8",
      timeout: 70000,
    });
  const result = recover("part.age", "part.bin");
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    exit_code: 0,
    passphrase_prompts: 1,
  });
  expect(
    (await readFile(join(directory, "part.bin"))).equals(Buffer.from(bytes)),
  ).toBe(true);
  const corrupt = encrypted.ciphertext.slice();
  corrupt[corrupt.length - 1] = (corrupt[corrupt.length - 1] ?? 0) ^ 1;
  await writeFile(join(directory, "corrupt.age"), corrupt, { mode: 0o600 });
  const refused = recover("corrupt.age", "uncommitted.bin");
  expect(refused.status).toBe(0);
  expect(JSON.parse(refused.stdout)).toEqual({
    exit_code: 1,
    passphrase_prompts: 1,
  });
});

it("recovers the same archive with both identity wraps and refuses their crossed passphrases", async () => {
  const replacement = "  synthetic new cedar moon lantern  ";
  const reply = await executeRecoveryCrypto({
    requestId: "00000000-0000-4000-8000-000000000002",
    operation: "rewrap",
    input: {
      material,
      passphrase,
      replacement: {
        passphrase: replacement,
        confirmation: replacement,
        independentRecoveryConfirmed: true,
      },
    },
  });
  if (reply.state !== "rewrapped") throw new Error("Synthetic rotation failed");
  expect(reply.material.recipient).toBe(material.recipient);
  await writeFile(
    join(directory, "rotated-key.age"),
    decodeRecoveryIdentity(reply.material.encryptedIdentity),
    { mode: 0o600 },
  );
  for (const [index, trial] of [
    { identity: "key.age", passphrase, expected: 0 },
    { identity: "rotated-key.age", passphrase: replacement, expected: 0 },
    { identity: "key.age", passphrase: replacement, expected: 1 },
    { identity: "rotated-key.age", passphrase, expected: 1 },
  ].entries()) {
    const output = join(directory, `rotation-${index}.bin`);
    const result = spawnSync("python3", [driver], {
      input: JSON.stringify({
        binary,
        identity: join(directory, trial.identity),
        input: join(directory, "archive.age"),
        output,
        passphrase: trial.passphrase,
      }),
      encoding: "utf8",
      timeout: 70000,
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      exit_code: trial.expected,
      passphrase_prompts: 1,
    });
    if (trial.expected === 0)
      expect(await readFile(output, "utf8")).toBe(plaintext);
  }
});
