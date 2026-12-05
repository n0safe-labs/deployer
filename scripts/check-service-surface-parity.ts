/**
 * Fail if the BFF and the dashboard stop sharing ONE composed contract.
 *
 * ── WHY THIS CHANGED ─────────────────────────────────────────────────────────
 * The original check compared two hand-maintained `service-surface.ts` copies
 * (BFF + `apps/web`). That web app no longer exists: both the BFF and the
 * dashboard now alias the same `bffContract` from `@deployer/bff-contracts`.
 * The risk is no longer line drift between two lists; it is one side silently
 * composing a different router (or adding a local procedure) and the console
 * calling a name the BFF does not serve.
 *
 * This check reads the two composition roots and requires:
 *   - the same import source (`@deployer/bff-contracts`);
 *   - the same exported name (`appContract`);
 *   - no second local router/procedure definition in either file.
 *
 * Usage: bun scripts/check-service-surface-parity.ts
 */
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const COPIES = [
    resolve(ROOT, 'apps/api/tier/bff/src/orpc/app-contract.ts'),
    resolve(ROOT, 'apps/dashboard/src/lib/orpc/app-contract.ts'),
]

const SOURCE = '@deployer/bff-contracts'
const EXPORT = 'appContract'

function fail(message: string): never {
    console.error(message)
    process.exit(1)
}

const missing = COPIES.filter((path) => !existsSync(path))
if (missing.length > 0) {
    fail(
        'contract composition root missing:\n' +
            missing.map((path) => `  ${relative(ROOT, path)}`).join('\n')
    )
}

for (const path of COPIES) {
    const source = readFileSync(path, 'utf8')
    const relativePath = relative(ROOT, path)

    if (!source.includes(`from '${SOURCE}'`)) {
        fail(
            `${relativePath} must compose the shared contract from '${SOURCE}'; ` +
                'a local router would drift from the BFF.'
        )
    }
    if (!new RegExp(`export\\s+const\\s+${EXPORT}\\b`).test(source)) {
        fail(
            `${relativePath} must export the shared router as '${EXPORT}'.`
        )
    }
    // A local procedure/router would make one side serve names the other does not.
    if (
        /\boc\s*\.\s*router\s*\(/.test(source) ||
        /\bprocedure\s*\(/.test(source) ||
        /\bdefineContract\s*\(/.test(source)
    ) {
        fail(
            `${relativePath} defines its own procedures/router; ` +
                `the console and the BFF must use the shared '${EXPORT}'.`
        )
    }
}

console.log(
    `service surface parity OK (${COPIES.length} composition roots -> ${SOURCE}.${EXPORT})`
)
