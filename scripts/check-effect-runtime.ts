/**
 * C2 — `EffectRuntime` never leaks out of the package that owns it.
 *
 * A domain service yields tags; a boundary takes `EffectHost`. Handing either of them the
 * runtime instead hides the call graph behind `runPromise` and makes "who forked this, and
 * can it be stopped?" unanswerable. `packages/nest/effect` may use it; `apps/api` may not.
 *
 * The one documented exception is the health service's `scopeReport()` migration report
 * (docs/architecture/effect-host.md, rule 4). It is listed here by name, with its reason,
 * and printed on every run — an allowlist entry is never silent.
 *
 * Usage: bun scripts/check-effect-runtime.ts
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const SCAN = [resolve(ROOT, 'apps/api')]
const SKIP = new Set(['node_modules', 'dist', '.turbo', '.next', '__tests__'])

/** Paths (repo-relative) that may name `EffectRuntime`, each with the reason it may. */
const EXEMPT: ReadonlyArray<{ file: string; reason: string }> = [
    {
        file: 'apps/api/tier/health/src/main.ts',
        reason: 'scopeReport() migration report — allowed by docs/architecture/effect-host.md rule 4',
    },
    {
        file: 'apps/api/tier/runtime/src/e2e/deployment-workflows/support/runtime-deployment-harness.ts',
        reason: 'Vitest E2E harness drives Effect services directly; not shipped in the service',
    },
]

const PATTERNS: ReadonlyArray<{ kind: string; pattern: RegExp }> = [
    {
        kind: 'import',
        pattern:
            /import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?(?:\{[^}]*\bEffectRuntime\b[^}]*\}|\*\s+as\s+EffectRuntime)\s*from/g,
    },
    { kind: 'import', pattern: /import\s+EffectRuntime\s+from/g },
    { kind: 'constructor injection', pattern: /:\s*EffectRuntime\b/g },
    {
        kind: '@Inject(EffectRuntime)',
        pattern: /@Inject\(\s*EffectRuntime\s*\)/g,
    },
    { kind: 'container lookup', pattern: /\.get\(\s*EffectRuntime\s*\)/g },
]

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (
            entry.name.endsWith('.ts') &&
            !entry.name.endsWith('.d.ts') &&
            !entry.name.endsWith('.spec.ts') &&
            !entry.name.endsWith('.e2e-spec.ts')
        )
            out.push(path)
    }
    return out
}

function lineOf(source: string, index: number): number {
    let line = 1
    for (let i = 0; i < index; i += 1) if (source[i] === '\n') line += 1
    return line
}

const findings: Array<{ file: string; line: number; kind: string }> = []
const exempted = new Set<string>()

for (const file of SCAN.flatMap((dir) => walk(dir))) {
    const rel = relative(ROOT, file)
    const source = readFileSync(file, 'utf8')
    const exempt = EXEMPT.find((entry) => entry.file === rel)
    if (exempt !== undefined) exempted.add(rel)
    for (const { kind, pattern } of PATTERNS) {
        if (exempt !== undefined) continue
        for (const match of source.matchAll(pattern)) {
            findings.push({
                file: rel,
                line: lineOf(source, match.index),
                kind,
            })
        }
    }
}

for (const entry of EXEMPT) {
    if (exempted.has(entry.file))
        console.log(`EXEMPT: ${entry.file} — ${entry.reason}`)
}

if (findings.length > 0) {
    console.error(
        `FAIL: EffectRuntime used outside packages/nest/effect (${findings.length}):`
    )
    for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.kind}`)
    console.error(
        '\nInject `EffectHost` at the boundary, or yield the tag from your Effect program. The runtime is not a dependency.'
    )
    process.exit(1)
}

console.log(
    'OK: no EffectRuntime use in apps/api beyond the documented exemption.'
)
