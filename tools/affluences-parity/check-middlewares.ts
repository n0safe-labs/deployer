/**
 * Acceptance check: the REAL Affluences middlewares against the deployer's kind schemas.
 *
 * `analyze.py --json` dumps every rendered Middleware with its raw spec. This script maps the
 * Traefik key to the deployer kind, validates and renders it, and reports the ones a policy
 * refuses (a refusal is a finding, not a bug: the platform is stricter than a raw Traefik file).
 *
 *   bun run tools/affluences-parity/check-middlewares.ts /tmp/affluences-inventory.json
 */
import { readFileSync } from 'node:fs'

import {
    renderMiddleware,
    validateMiddleware,
    type MiddlewareKindId,
} from '../../packages/capabilities/src/index'

type RawMiddleware = {
    name: string
    traefikKey: string
    deployerKind: MiddlewareKindId | null
    config: unknown
}

const inventory = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as {
    rows: { app: string; env: string; middleware: RawMiddleware[] }[]
}

const seen = new Set<string>()
const invalid: string[] = []
const rendered: string[] = []

for (const row of inventory.rows) {
    for (const middleware of row.middleware) {
        const key = `${row.app}/${middleware.name}`
        if (seen.has(key)) continue
        seen.add(key)

        if (middleware.deployerKind === null) {
            invalid.push(`${key}: kind '${middleware.traefikKey}' is not supported`)
            continue
        }

        const issues = validateMiddleware(middleware.deployerKind, middleware.config)
        const document = renderMiddleware(middleware.deployerKind, middleware.config)
        if (issues.length > 0 || document === null) {
            invalid.push(
                `${key} (${middleware.deployerKind}): ${issues
                    .map((issue) => `${issue.path || '<root>'}: ${issue.message}`)
                    .join('; ')}`
            )
            continue
        }
        rendered.push(`${key} (${middleware.deployerKind})`)
    }
}

console.log(`distinct middlewares: ${String(seen.size)}`)
console.log(`rendered: ${String(rendered.length)}`)
console.log(`refused: ${String(invalid.length)}`)
for (const line of invalid) console.log(`  - ${line}`)
process.exit(invalid.length === 0 ? 0 : 1)
