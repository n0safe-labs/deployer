/**
 * Every contract procedure declares its typed errors.
 *
 * The declaration is what turns a thrown `ORPCError` into a DEFINED error on the
 * client: without it the failure still arrives, but untyped and impossible to match
 * on. It is also the one part of a contract a reviewer cannot infer from the
 * handler, so it drifts silently.
 *
 * A procedure is a `export const <name>Contract = ... .build()` chain. Its segment
 * runs until the next top-level `export`, and must contain `.errors(...)`.
 *
 * Usage: bun scripts/check-contract-errors.ts
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const CONTRACTS = join(ROOT, 'packages/contracts')
const SKIP = new Set(['node_modules', 'dist', '.turbo'])

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (entry.name.endsWith('.ts')) out.push(path)
    }
    return out
}

const missing: string[] = []
let total = 0

for (const file of walk(CONTRACTS)) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/export const (\w+Contract)\s*=/g)) {
        const start = match.index
        const rest = text.slice(match.index + match[0].length)
        const next = /\nexport (?:const|type|interface|function|\{)/.exec(rest)
        const segment = text.slice(
            start,
            next === null ? text.length : start + match[0].length + next.index
        )
        if (!segment.includes('.build()')) continue
        total += 1
        if (!segment.includes('.errors('))
            missing.push(`${relative(ROOT, file)}: ${match[1]}`)
    }
}

if (missing.length > 0) {
    console.log(
        `FAIL: ${missing.length} of ${total} contract procedures declare no .errors()\n`
    )
    for (const site of missing) console.log(`  ${site}`)
    console.log(
        "\nSpread the package's error contracts (standardDomainErrorContracts for HTTP, meshDomainErrorContracts for mesh)."
    )
    process.exit(1)
}

console.log(`OK: all ${total} contract procedures declare .errors()`)
