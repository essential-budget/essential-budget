import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { lockedLicenseInputs } from "./policy/licenses.js";

export function readLicenseInputs() {
  const decoded = ts.parseConfigFileTextToJson(
    "bun.lock",
    readFileSync("bun.lock", "utf8"),
  );
  if (decoded.error) throw new Error("Cannot parse Bun lockfile");
  const bun: unknown = decoded.config;
  const cargo = [
    "apps/desktop/src-tauri/Cargo.lock",
    "apps/desktop/src-tauri/native/Cargo.lock",
    "packages/native-probe/src-tauri/Cargo.lock",
  ].map((file): unknown =>
    JSON.parse(
      execFileSync(
        "python3",
        [
          "-c",
          "import json,sys,tomllib; print(json.dumps(tomllib.load(open(sys.argv[1], 'rb'))))",
          file,
        ],
        { encoding: "utf8" },
      ),
    ),
  );
  return lockedLicenseInputs(bun, cargo);
}
