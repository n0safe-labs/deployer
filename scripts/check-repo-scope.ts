#!/usr/bin/env bun
/**
 * Fail on any `@repo/*` module specifier or dependency.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The workspace scope was renamed `@repo` -> `@deployer` (`scripts/migrate-repo-scope.ts`). A
 * specifier the rename missed is just a string to TypeScript: `bun check --no-script` passes and the
 * failure is `Cannot find module '@repo/x'` at runtime, in whichever container imports it first.
 *
 * What counts as a hit: `@repo/` followed by a package name, inside a quoted specifier or a
 * `package.json` dependency key. A bare `'@repo/'` prefix test or a comment that names the old scope
 * does not.
 *
 * Run: `bun --bun scripts/check-repo-scope.ts`
 */

import { Glob } from 'bun'
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '..')

/** `@repo/<name>` in a quoted specifier: an import, a re-export, a `require`, a dep name. */
const SPECIFIER = /(['"`])@repo\/[\w@./-]+\1/g

/** Files whose body is prose about the old scope, not a reference to it. */
const SKIP = new Set(['scripts/check-repo-scope.ts', 'scripts/migrate-repo-scope.ts'])

const SCANNED = [
    'apps/**/*.{ts,tsx,mts,cts,js,mjs,cjs,json}',
    'packages/**/*.{ts,tsx,mts,cts,js,mjs,cjs,json}',
    'tooling/**/*.{ts,tsx,mts,cts,js,mjs,cjs,json}',
    'scripts/**/*.{ts,tsx,mts,cts,js,mjs,cjs,json}',
    'package.json',
]

const EXCLUDED = /(^|\/)(node_modules|dist|\.turbo|\.next|coverage)\//

/** A comment documents the old scope; it does not reference a package. */
const isComment = (line: string) => /^\s*(\/\/|\/\*|\*)/.test(line)

export interface Violation {
    readonly file: string
    readonly line: number
    readonly text: string
}

/** The `@repo/*` references in one file, one per line. */
export function findRepoScope(
    source: string,
    file: string
): readonly Violation[] {
    const violations: Violation[] = []

    source.split('\n').forEach((text, index) => {
        const line = index + 1
        if (isComment(text)) return

        if (file.endsWith('package.json')) {
            // A dependency key is the name itself, not a quoted specifier in a value.
            const key = /"(@repo\/[^"]+)"\s*:/.exec(text)
            if (key !== null)
                violations.push({ file, line, text: key[1] as string })
            return
        }

        for (const match of text.matchAll(SPECIFIER))
            violations.push({ file, line, text: match[0] })
    })

    return violations
}

if (import.meta.main) {
    const violations: Violation[] = []
    let scanned = 0

    for (const pattern of SCANNED) {
        for (const rel of new Glob(pattern).scanSync({ cwd: ROOT })) {
            if (EXCLUDED.test(rel) || SKIP.has(rel)) continue
            scanned += 1
            violations.push(
                ...findRepoScope(
                    fs.readFileSync(path.join(ROOT, rel), 'utf8'),
                    rel
                )
            )
        }
    }

    if (violations.length > 0) {
        console.log(
            `FAIL: ${String(violations.length)} reference(s) to the retired '@repo/' scope\n`
        )
        for (const { file, line, text } of violations)
            console.log(`  ${file}:${String(line)}  ${text}`)
        console.log(
            '\nRename the scope to @deployer (bun --bun scripts/migrate-repo-scope.ts) or drop the dead reference.'
        )
        process.exit(1)
    }

    console.log(
        `OK: no '@repo/' specifier or dependency in ${String(scanned)} files`
    )
}
