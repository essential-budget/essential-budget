import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { arch, platform, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  Decrypter,
  Encrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { afterAll, beforeAll, expect, it } from "vitest";

// Nonproduction interoperability fixture. Only synthetic keys and bytes are used.
const repository = fileURLToPath(new URL("../../../", import.meta.url));
const target = `${platform() === "darwin" ? "darwin" : "linux"}-${arch() === "x64" ? "amd64" : "arm64"}`;
const binary = join(repository, ".local/age/1.3.2", target, "age");
const driver = fileURLToPath(new URL("./age-cli-pty.py", import.meta.url));
let directory: string;
let identity: string;
let recipient: string;
let passphrase: string;
let encryptedIdentity: Uint8Array;

beforeAll(async () => {
  const version = spawnSync(binary, ["--version"], {
    encoding: "utf8",
    timeout: 10000,
  });
  expect(
    version.status,
    "Run the recovery probe task to prepare the pinned CLI",
  ).toBe(0);
  expect(version.stdout.trim()).toBe("v1.3.2");
  directory = await mkdtemp(join(tmpdir(), "eb-recovery-proof-"));
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
  passphrase = randomBytes(32).toString("base64url");
  const encrypter = new Encrypter();
  // Keep the library's default cost (2^18); do not weaken it for a faster proof.
  encrypter.setPassphrase(passphrase);
  encryptedIdentity = await encrypter.encrypt(identity + "\n");
  await writeFile(join(directory, "key.age"), encryptedIdentity, {
    mode: 0o600,
  });
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

it("recovers a streamed archive with only encrypted identity and passphrase through the standalone CLI", async () => {
  const bytes = 128 * 1024 * 1024;
  let remaining = bytes;
  const expected = createHash("sha256");
  const rssBefore = process.memoryUsage().rss;
  let peakRss = rssBefore;
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining === 0) return controller.close();
      const chunk = randomBytes(Math.min(65536, remaining));
      remaining -= chunk.byteLength;
      expected.update(chunk);
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      controller.enqueue(chunk);
    },
  });
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const start = performance.now();
  const encrypted = await encrypter.encrypt(source);
  const archive = join(directory, "archive.age");
  await pipeline(
    encrypted,
    createWriteStream(archive, { flags: "wx", mode: 0o600 }),
  );
  expect((await stat(archive)).size).toBe(encrypted.size(bytes));
  const output = join(directory, "recovered.bin");
  const result = spawnSync("python3", [driver], {
    input: JSON.stringify({
      binary,
      identity: join(directory, "key.age"),
      input: archive,
      output,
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
  const actual = createHash("sha256");
  for await (const chunk of createReadStream(output)) actual.update(chunk);
  expect(actual.digest("hex")).toBe(expected.digest("hex"));
  expect((await stat(output)).size).toBe(bytes);
  console.info(
    JSON.stringify({
      proof: "streamed-cli-recovery",
      bytes,
      elapsedMs: Math.round(performance.now() - start),
      sampledRssGrowthBytes: peakRss - rssBefore,
    }),
  );
});

it("decrypts standalone CLI ciphertext with the recovered TypeScript identity", async () => {
  const input = randomBytes(65537);
  const result = spawnSync(binary, ["--encrypt", "--recipient", recipient], {
    input,
    timeout: 10000,
  });
  expect(result.status).toBe(0);
  const key = new Decrypter();
  key.addPassphrase(passphrase);
  const recovered = await key.decrypt(encryptedIdentity, "text");
  expect(recovered.trim()).toBe(identity);
  const decrypter = new Decrypter();
  decrypter.addIdentity(recovered.trim());
  const output = await decrypter.decrypt(
    new ReadableStream({
      start(controller) {
        controller.enqueue(result.stdout);
        controller.close();
      },
    }),
  );
  const chunks: Uint8Array[] = [];
  for await (const chunk of output) chunks.push(chunk);
  expect(Buffer.concat(chunks)).toEqual(input);
});

it("rejects a wrong recovery passphrase", async () => {
  const key = new Decrypter();
  key.addPassphrase("synthetic-incorrect-passphrase");
  await expect(key.decrypt(encryptedIdentity)).rejects.toThrow();
});

it.each([0, 1, 65535, 65536, 65537, 131072])(
  "preserves stream boundaries for %i bytes",
  async (bytes) => {
    const input = randomBytes(bytes);
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    const encrypted = await encrypter.encrypt(
      Readable.toWeb(Readable.from([input])),
    );
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    const plaintext = await decrypter.decrypt(encrypted);
    const chunks: Uint8Array[] = [];
    for await (const chunk of plaintext) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(input);
  },
);

it.each(["truncated", "tampered"])(
  "rejects %s ciphertext without accepting recovery",
  async (mode) => {
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    let ciphertext = await encrypter.encrypt(randomBytes(131073));
    if (mode === "truncated") ciphertext = ciphertext.slice(0, -1);
    else {
      const last = ciphertext.at(-1);
      if (last === undefined) throw new Error("Expected nonempty ciphertext");
      ciphertext[ciphertext.length - 1] = last ^ 1;
    }
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    await expect(decrypter.decrypt(ciphertext)).rejects.toThrow();
  },
);

it("records the identity work factor without persisting a plaintext key", async () => {
  const stored = await readFile(join(directory, "key.age"));
  expect(stored.includes(Buffer.from(identity))).toBe(false);
  expect(stored.subarray(0, 100).toString()).toMatch(/-> scrypt \S+ 18\n/);
});
