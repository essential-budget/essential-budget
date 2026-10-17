import { readFileSync } from "node:fs";
import {
  licenseInventorySchema,
  licenseInventoryIssues,
} from "./policy/licenses.js";
import { readLicenseInputs } from "./license-inputs.js";

const expected = readLicenseInputs();
const inventory = licenseInventorySchema.parse(
  JSON.parse(readFileSync("third-party-licenses.json", "utf8")),
);
const issues = licenseInventoryIssues(expected, inventory);
if (issues.length) throw new Error(issues.join("\n"));
console.log(
  `License inventory covers ${expected.length} exact locked package versions and integrity values`,
);
