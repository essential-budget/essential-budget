"""Exercise real rejection gates; restore only this fixture's temporary changes."""
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
logs = root / '.local' / 'foundation' / 'controls'
logs.mkdir(parents=True, exist_ok=True)
inventory_path = root / 'source-inventory.json'
original_inventory = inventory_path.read_bytes()
created = []
# The two coverage controls run the whole unit suite, which took 321 s in CI's static stage
# on its own (2026-11-29); its limit is that measurement with a margin, not a budget.
COVERAGE_TIMEOUT = 900


def reject(label, command, marker, timeout=120):
    result = subprocess.run(command, cwd=root, capture_output=True, text=True, timeout=timeout)
    output = result.stdout + result.stderr
    (logs / (label + '.log')).write_text(output)
    assert result.returncode != 0 and marker in output, 'Expected gate rejection not established: ' + label
    print('Negative control rejected:', label, flush=True)


def fixture(name, content, pure=False):
    path = root / name
    assert not path.exists(), 'Control refuses to replace existing source'
    path.write_text(content)
    created.append(path)
    if pure:
        data = json.loads(inventory_path.read_text())
        data[name] = {'kind': 'pure', 'reason': 'Temporary negative coverage control'}
        inventory_path.write_text(json.dumps(data, indent=2) + '\n')


def restore():
    for path in created:
        path.unlink(missing_ok=True)
    created.clear()
    inventory_path.write_bytes(original_inventory)


try:
    fixture('packages/core/src/unimported-control.ts', 'export function unimportedControl() { return 41; }\n', True)
    reject('unimported-pure', ['bun', 'x', '--no-install', 'vitest', 'run', '--config', 'vitest.unit.config.ts', '--coverage', '--coverage.reportsDirectory=' + str(logs / 'unimported-coverage')], 'unimported-control.ts', COVERAGE_TIMEOUT)
    restore()
    fixture('scripts/policy/branch-control.ts', 'export function branchControl(flag: boolean) { return flag ? 3 : 8; }\n', True)
    fixture('scripts/tests/branch-control.unit.test.ts', 'import {it,expect} from "vitest"; import {branchControl} from "../policy/branch-control.js"; it("one branch",()=>{expect(branchControl(true)).toBe(3)});\n')
    reject('uncovered-branch', ['bun', 'x', '--no-install', 'vitest', 'run', '--config', 'vitest.unit.config.ts', '--coverage', '--coverage.reportsDirectory=' + str(logs / 'branch-coverage')], 'branches', COVERAGE_TIMEOUT)
    restore()
    fixture('packages/core/src/unclassified-control.ts', 'export const unchecked = 1;\n')
    reject('unclassified-source', ['bun', 'scripts/check-source.ts'], 'unclassified-control.ts')
    restore()
    fixture('packages/native-probe/unclassified-control.c', 'int fixture_control(void) { return 0; }\n')
    reject('unclassified-native-c', ['bun', 'scripts/check-source.ts'], 'unclassified-control.c')
    restore()
    fixture('apps/web/src/private-control.ts', 'export {runtimeSchema} from "../../../packages/core/src/runtime.js";\n')
    reject('private-package-import', ['bun', 'scripts/check-boundaries.ts'], 'Private cross-workspace import')
    restore()
    fixture('apps/web/src/private-control.ts', 'export type Runtime = import("../../../packages/core/src/runtime.js").Runtime;\n')
    reject('private-type-import', ['bun', 'scripts/check-boundaries.ts'], 'Private cross-workspace import')
    restore()
    fixture('apps/web/src/private-control.ts', 'export {runtimeSchema} from "@essential-budget/platform/dist/index.js";\n')
    reject('private-export-subpath', ['bun', 'scripts/check-boundaries.ts'], 'Undeclared/private package import')
    restore()
    fixture('apps/web/src/private-control.ts', 'const hidden = "../../../packages/core/src/runtime.js"; void import(hidden);\n')
    reject('nonliteral-module-import', ['bun', 'scripts/check-boundaries.ts'], 'Nonliteral module import')
    restore()
    fixture('apps/web/src/private-control.ts', 'export {validateImageBytes} from "@essential-budget/platform/server/image-validation";\n')
    reject('browser-service-import', ['bun', 'scripts/check-boundaries.ts'], 'Service implementation import forbidden')
    restore()
    fixture('packages/platform/src/service-boundary-control.ts', 'export {validateImageBytes} from "./server/image-validation.js";\n')
    reject('public-service-reexport', ['bun', 'scripts/check-boundaries.ts'], 'Service implementation import forbidden')
    restore()
    fixture('packages/core/src/nonportable-control.ts', 'import {readFileSync} from "node:fs"; export const read = readFileSync;\n')
    reject('nonportable-core-import', ['bun', 'scripts/check-boundaries.ts'], 'Nonportable core import')
    restore()
    fixture('apps/web/src/untranslated-control.tsx', 'export const Control = () => <input placeholder={"Untranslated"} />;\n')
    reject('untranslated-prop', ['bun', 'scripts/check-localization.ts'], 'untranslated UI literal')
    restore()
    fixture('apps/web/src/translation-key-control.ts', 'import {useTranslation} from "react-i18next"; export function useControl() { return useTranslation().t("missing_typed_key"); }\n')
    reject('invalid-translation-key', ['bun', 'run', '--cwd', 'apps/web', 'type-check'], 'missing_typed_key')
    restore()
    package = root / 'packages/core/package.json'
    original = package.read_bytes()
    try:
        data = json.loads(original)
        data['dependencies']['@essential-budget/platform'] = 'workspace:*'
        package.write_text(json.dumps(data, indent=2) + '\n')
        reject('dependency-cycle-direction', ['bun', 'scripts/check-boundaries.ts'], 'Dependency cycle')
    finally:
        package.write_bytes(original)
finally:
    restore()
print('All fourteen foundation rejection controls passed')
