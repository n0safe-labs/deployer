#!/usr/bin/env bun
/**
 * Fail when a change touches a mapped source area without a docs change in the same change set.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The repository rule says new concepts, routes, contracts, table ownership and
 * scripts update their documentation in the same change (root `AGENTS.md`).
 * Reviewers should not be the only gate: this script maps a narrow set of
 * source areas to the documentation globs that must change alongside them.
 * Unrelated edits (components, tests, config, docs-only changes) never trigger
 * a rule, keeping the gate quiet on normal work.
 *
 * ── CHANGED FILES ──────────────────────────────────────────────────────────
 * Default: `git diff --name-only` against the merge-base of `--base <ref>`
 * (or `$GITHUB_BASE_REF`, defaulting to `origin/rewrite-v3`), falling back to
 * the base ref itself. The diff is from that commit to the working tree, so
 * committed and uncommitted changes both count locally; CI has a clean tree.
 * If git is unavailable or no base ref can be resolved, the gate prints SKIP
 * and exits 0 rather than blocking a checkout that cannot answer the question.
 *
 * `--files <path[,path]>` (repeatable) bypasses git for tests and synthetic
 * checks.
 *
 * Usage:
 *   bun --bun scripts/check-docs-same-change.ts [--base <ref>] [--files <paths>]
 */
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

export interface DocsRule {
    readonly id: string
    readonly description: string
    readonly sources: readonly string[]
    readonly exclude?: readonly string[]
    readonly docs: readonly string[]
    readonly hint: string
}

export const DOCS_RULES: readonly DocsRule[] = [
    {
        id: 'dashboard-route',
        description: 'dashboard route, navigation or settings area changed',
        sources: [
            'apps/dashboard/src/app/**/route.info.ts',
            'apps/dashboard/src/lib/nav/nav.ts',
            'apps/dashboard/src/app/**/settings-areas.ts',
        ],
        docs: [
            'docs/architecture/**',
            'docs/feature-catalogue.md',
            'docs/reference/**',
            'apps/doc/content/docs/**',
        ],
        hint: 'Update the console architecture/contracts docs or a published docs page, and regenerate docs/feature-catalogue.md when routes change.',
    },
    {
        id: 'contract',
        description: 'contract barrel or module changed',
        sources: [
            'packages/contracts/**/index.ts',
            'packages/contracts/**/modules/**/*.ts',
            'packages/contracts/**/modules/**/*.tsx',
        ],
        exclude: ['**/*.spec.ts', '**/*.spec.tsx', '**/*.test.ts'],
        docs: [
            'docs/ORPC-TYPE-CONTRACTS.md',
            'docs/architecture/**',
            'docs/feature-catalogue.md',
            'docs/reference/**',
            'apps/doc/content/docs/reference/**',
        ],
        hint: 'Update docs/ORPC-TYPE-CONTRACTS.md (or the architecture/API reference docs) and regenerate docs/feature-catalogue.md for contract changes.',
    },
    {
        id: 'schema-ownership',
        description: 'schema table, migration or table ownership changed',
        sources: [
            'packages/schema/src/ownership/table-ownership.ts',
            'packages/schema/src/global/**/*.ts',
            'packages/schema/migrations/global/**/*.sql',
        ],
        exclude: ['**/*.spec.ts'],
        docs: [
            'docs/architecture/**',
            'docs/feature-catalogue.md',
            'docs/reference/**',
            'apps/doc/content/docs/reference/**',
        ],
        hint: 'Document schema/ownership changes in docs/architecture/** or docs/reference/**, and regenerate docs/feature-catalogue.md after ownership edits.',
    },
    {
        id: 'script',
        description: 'repository script changed',
        sources: [
            'scripts/**/*.ts',
            'scripts/**/*.mts',
            'scripts/**/*.mjs',
            'scripts/**/*.js',
            'scripts/**/*.sh',
            'scripts/**/*.py',
        ],
        exclude: [
            'scripts/__tests__/**',
            'scripts/vitest.config.mts',
            'scripts/lib/**',
            '**/*.spec.ts',
            '**/*.test.ts',
        ],
        docs: [
            'docs/docs-governance.md',
            'docs/README.md',
            'docs/architecture/**',
            'docs/runbooks/**',
            'AGENTS.md',
        ],
        hint: 'Document the new or changed script in docs/docs-governance.md, docs/README.md, a runbook or the nearest AGENTS.md.',
    },
    {
        id: 'feature-wave',
        description: 'feature-wave roadmap or integration record changed',
        sources: ['docs/feature-wave/**'],
        docs: [
            'docs/feature-catalogue.md',
            'docs/reference/**',
            'apps/doc/content/docs/**',
        ],
        hint: 'Regenerate docs/feature-catalogue.md for roadmap/integration changes, or update the published docs page that describes the wave.',
    },
]

export interface DocsViolation {
    readonly rule: string
    readonly description: string
    readonly sources: readonly string[]
    readonly requiredDocs: readonly string[]
    readonly hint: string
}

export interface SatisfiedRule {
    readonly rule: string
    readonly sources: readonly string[]
    readonly matchedDocs: readonly string[]
}

export interface DocsSameChangeResult {
    readonly changedFiles: readonly string[]
    readonly violations: readonly DocsViolation[]
    readonly satisfied: readonly SatisfiedRule[]
}

function compareText(left: string, right: string): number {
    if (left < right) return -1
    if (left > right) return 1
    return 0
}

/** Normalize a changed path: no leading `./`, forward slashes, trimmed. */
export function normalizeChangedPath(file: string): string {
    return file
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
}

const globCache = new Map<string, RegExp>()

/** Small pure glob matcher: `**`, `*`, `?`; `*` never crosses `/`. */
export function globToRegExp(glob: string): RegExp {
    const cached = globCache.get(glob)
    if (cached !== undefined) return cached
    let pattern = '^'
    for (let i = 0; i < glob.length; i += 1) {
        const char = glob[i] ?? ''
        if (char === '*') {
            if (glob[i + 1] === '*') {
                if (glob[i + 2] === '/') {
                    pattern += '(?:.*/)?'
                    i += 2
                } else {
                    pattern += '.*'
                    i += 1
                }
            } else {
                pattern += '[^/]*'
            }
        } else if (char === '?') {
            pattern += '[^/]'
        } else {
            pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        }
    }
    const compiled = new RegExp(`${pattern}$`)
    globCache.set(glob, compiled)
    return compiled
}

export function matchesGlob(file: string, glob: string): boolean {
    return globToRegExp(glob).test(file)
}

export function matchesAnyGlob(
    file: string,
    globs: readonly string[]
): boolean {
    return globs.some((glob) => matchesGlob(file, glob))
}

function matchesRuleSource(file: string, rule: DocsRule): boolean {
    if (!matchesAnyGlob(file, rule.sources)) return false
    if (rule.exclude !== undefined && matchesAnyGlob(file, rule.exclude))
        return false
    return true
}

/**
 * Pure mapping: changed paths -> required docs violations.
 * Only mapped source areas trigger; a rule is satisfied by at least one
 * changed file matching one of its docs globs.
 */
export function evaluateDocsSameChange(
    changedFiles: readonly string[]
): DocsSameChangeResult {
    const files = [
        ...new Set(
            changedFiles.map(normalizeChangedPath).filter((file) => file !== '')
        ),
    ].sort(compareText)

    const violations: DocsViolation[] = []
    const satisfied: SatisfiedRule[] = []
    for (const rule of DOCS_RULES) {
        const sources = files.filter((file) => matchesRuleSource(file, rule))
        if (sources.length === 0) continue
        const matchedDocs = files.filter((file) =>
            matchesAnyGlob(file, rule.docs)
        )
        if (matchedDocs.length === 0) {
            violations.push({
                rule: rule.id,
                description: rule.description,
                sources,
                requiredDocs: rule.docs,
                hint: rule.hint,
            })
        } else {
            satisfied.push({
                rule: rule.id,
                sources,
                matchedDocs,
            })
        }
    }
    return { changedFiles: files, violations, satisfied }
}

export interface CliOptions {
    readonly base?: string
    readonly files?: readonly string[]
    readonly help?: boolean
}

/** Parse CLI arguments; returns undefined on malformed input. */
export function parseArgs(argv: readonly string[]): CliOptions | undefined {
    let base: string | undefined
    let files: string[] | undefined
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i] ?? ''
        if (arg === '--base') {
            const value = argv[i + 1]
            if (value === undefined || value.startsWith('--')) {
                console.error('--base needs a git ref.')
                return undefined
            }
            base = value
            i += 1
        } else if (arg.startsWith('--base=')) {
            const value = arg.slice('--base='.length)
            if (value === '') {
                console.error('--base needs a git ref.')
                return undefined
            }
            base = value
        } else if (arg === '--files') {
            const value = argv[i + 1]
            if (value === undefined || value.startsWith('--')) {
                console.error('--files needs a path list.')
                return undefined
            }
            files = [...(files ?? []), ...splitFiles(value)]
            i += 1
        } else if (arg.startsWith('--files=')) {
            const value = arg.slice('--files='.length)
            if (value === '') {
                console.error('--files needs a path list.')
                return undefined
            }
            files = [...(files ?? []), ...splitFiles(value)]
        } else if (arg === '--help' || arg === '-h') {
            return { help: true }
        } else {
            console.error(`Unknown argument: ${arg}`)
            return undefined
        }
    }
    return {
        ...(base === undefined ? {} : { base }),
        ...(files === undefined ? {} : { files }),
    }
}

function splitFiles(value: string): string[] {
    return value
        .split(/[,\n]/)
        .map((file) => file.trim())
        .filter((file) => file !== '')
}

function runGit(
    args: readonly string[]
):
    | { readonly ok: true; readonly stdout: string }
    | { readonly ok: false; readonly reason: string } {
    const result = spawnSync('git', args, {
        cwd: ROOT,
        encoding: 'utf8',
    })
    if (result.error !== undefined) {
        return { ok: false, reason: result.error.message }
    }
    if (result.status !== 0) {
        const stderr = `${result.stderr ?? ''}`.trim()
        return {
            ok: false,
            reason:
                stderr === ''
                    ? `git ${args.join(' ')} exited ${String(result.status)}`
                    : stderr,
        }
    }
    return { ok: true, stdout: `${result.stdout ?? ''}` }
}

export interface DiffResolution {
    readonly ok: boolean
    readonly files: readonly string[]
    readonly baseRef?: string
    readonly reason?: string
}

/** Resolve changed files from git, handling missing git/base refs gracefully. */
export function resolveChangedFiles(options: {
    readonly base?: string
    readonly env?: Readonly<Record<string, string | undefined>>
}): DiffResolution {
    const env = options.env ?? process.env
    const candidates =
        options.base !== undefined
            ? [options.base]
            : env.GITHUB_BASE_REF !== undefined && env.GITHUB_BASE_REF !== ''
              ? [`origin/${env.GITHUB_BASE_REF}`, env.GITHUB_BASE_REF]
              : ['origin/rewrite-v3', 'rewrite-v3']

    let lastReason = 'git is unavailable or cwd is not a git repository'
    for (const ref of candidates) {
        const verified = runGit([
            'rev-parse',
            '--verify',
            '--quiet',
            `${ref}^{commit}`,
        ])
        if (!verified.ok) {
            lastReason = `base ref unavailable: ${ref}`
            continue
        }
        const mergeBase = runGit(['merge-base', ref, 'HEAD'])
        const baseCommit = mergeBase.ok ? mergeBase.stdout.trim() : ''
        const from = baseCommit === '' ? verified.stdout.trim() : baseCommit
        const diff = runGit(['diff', '--name-only', from])
        if (!diff.ok) {
            lastReason = diff.reason
            continue
        }
        const files = [
            ...new Set(
                diff.stdout
                    .split(/\r?\n/)
                    .map(normalizeChangedPath)
                    .filter((file) => file !== '')
            ),
        ].sort(compareText)
        return { ok: true, files, baseRef: ref }
    }
    return { ok: false, files: [], reason: lastReason }
}

function printViolations(violations: readonly DocsViolation[]): void {
    console.error(
        `FAIL: docs-same-change — ${String(violations.length)} source area(s) changed without matching documentation:\n`
    )
    for (const violation of violations) {
        console.error(`  [${violation.rule}] ${violation.description}`)
        console.error('    changed source(s):')
        for (const source of violation.sources) {
            console.error(`      - ${source}`)
        }
        console.error('    change at least one documented path matching:')
        for (const doc of violation.requiredDocs) {
            console.error(`      - ${doc}`)
        }
        console.error(`    hint: ${violation.hint}`)
        console.error('')
    }
    console.error(
        'Change the documentation in the same change set (or run with --files for a synthetic check).'
    )
}

function usage(): string {
    return 'Usage: bun --bun scripts/check-docs-same-change.ts [--base <ref>] [--files <path[,path]>]'
}

function main(argv: readonly string[]): number {
    const options = parseArgs(argv)
    if (options === undefined) {
        console.error(usage())
        return 2
    }
    if (options.help === true) {
        console.log(usage())
        return 0
    }

    let files: readonly string[]
    let source: string
    if (options.files !== undefined) {
        files = options.files
        source = '--files'
    } else {
        const resolved = resolveChangedFiles({ base: options.base })
        if (!resolved.ok) {
            console.log(
                `SKIP: docs-same-change — ${resolved.reason ?? 'git unavailable'}. Pass --base <ref> or --files when git cannot answer.`
            )
            return 0
        }
        files = resolved.files
        source = resolved.baseRef ?? 'git diff'
    }

    const result = evaluateDocsSameChange(files)
    if (result.violations.length > 0) {
        printViolations(result.violations)
        return 1
    }

    const satisfiedIds = result.satisfied.map((item) => item.rule)
    const suffix =
        satisfiedIds.length === 0
            ? 'no mapped source area required docs'
            : `${String(satisfiedIds.length)} mapped area(s) documented: ${satisfiedIds.join(', ')}`
    console.log(
        `PASS: docs-same-change (${source}) — ${String(result.changedFiles.length)} changed file(s), ${suffix}.`
    )
    return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
