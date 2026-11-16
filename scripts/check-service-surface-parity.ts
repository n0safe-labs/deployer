/**
 * Fail if the two `service-surface.ts` copies diverge.
 *
 * WHY THIS EXISTS
 * The service surface cannot live in `@deployer/bff-contracts`: a function returning the
 * full service router has an inferred type that exceeds TypeScript's declaration
 * serialization limit (TS7056), and that package emits declarations. So the list is
 * duplicated into the BFF (which serves it) and the web app (which calls it).
 *
 * Duplication without a check is how the two drift, and the drift surfaces as a runtime
 * 404 in whichever direction nobody tested. This compares the copies IGNORING whitespace
 * and comments, because those legitimately differ.
 *
 * Usage: bun scripts/check-service-surface-parity.ts
 */
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const COPIES = [
    resolve(ROOT, 'apps/api/tier/bff/src/orpc/service-surface.ts'),
    resolve(ROOT, 'apps/web/src/lib/orpc/service-surface.ts'),
]

/** The file's significant lines: no comments, no blank lines, no indentation. */
function normalized(path: string): string[] {
    return readFileSync(path, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(/\r?\n/)
        .map((line) => line.replace(/\/\/.*$/, '').trim())
        .filter((line) => line.length > 0)
}

const missing = COPIES.filter((path) => !existsSync(path))
if (missing.length > 0) {
    console.log('service surface copy missing:')
    for (const path of missing) console.log(`  ${relative(ROOT, path)}`)
    process.exit(1)
}

const [aPath, bPath] = COPIES as [string, string]
const [a, b] = COPIES.map(normalized) as [string[], string[]]
const onlyInA = a.filter((line) => !b.includes(line))
const onlyInB = b.filter((line) => !a.includes(line))

if (onlyInA.length === 0 && onlyInB.length === 0) {
    console.log(
        `service surface parity OK (${a.length} significant lines, ${COPIES.length} copies)`
    )
    process.exit(0)
}

console.log(
    'service surface copies DIVERGED — the BFF and the front disagree on the\n' +
        'public namespaces, which fails at runtime rather than at build time.\n'
)
for (const line of onlyInA)
    console.log(`  only in ${relative(ROOT, aPath)}: ${line}`)
for (const line of onlyInB)
    console.log(`  only in ${relative(ROOT, bPath)}: ${line}`)
process.exit(1)
