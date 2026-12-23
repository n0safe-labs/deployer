#!/usr/bin/env bun
/**
 * Verify `.github/workflows/ci.yml` script references and the multi-worktree PR
 * wave runbook.
 *
 * Checks:
 * 1. Every entry under a `scripts: |` block exists in root `package.json` scripts.
 * 2. Every `bun run <name>` reference in the workflow exists in root scripts.
 * 3. The multi-worktree PR wave runbook exists, contains its required links and
 *    workflow terms, and is linked from `docs/README.md`.
 * 4. The J-wave roadmap and integration ledger exist and are non-empty.
 *
 * Usage:
 *   bun --bun scripts/check-ci-workflow-docs.ts
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

export const RUNBOOK_PATH = 'docs/runbooks/multi-worktree-pr-wave.md'
export const ROADMAP_PATH = 'docs/feature-wave/J00-roadmap.md'
export const LEDGER_PATH = 'docs/feature-wave/J00-integration-ledger.md'
export const README_PATH = 'docs/README.md'

export const REQUIRED_DOC_PATHS = [
    RUNBOOK_PATH,
    ROADMAP_PATH,
    LEDGER_PATH,
    README_PATH,
] as const

export const REQUIRED_RUNBOOK_TOKENS = [
    'docs/feature-wave/J00-roadmap.md',
    'docs/feature-wave/J00-integration-ledger.md',
    'scripts/pr-conflict-triage.ts',
    'jwave',
    'worktree-manager',
    'pr-watcher-manager',
    'pr-conflict-fixer',
    'gh pr create',
    'checks.scripts',
    '../feature-wave/J00-roadmap.md',
    '../feature-wave/J00-integration-ledger.md',
    '../../scripts/pr-conflict-triage.ts',
    '../docs-governance.md',
] as const

export interface CiWorkflowDocsInput {
    readonly ciYaml: string
    readonly packageScripts: Readonly<Record<string, string>>
    readonly docs: Readonly<Record<string, string | undefined>>
}

export interface CiWorkflowDocsResult {
    readonly violations: readonly string[]
    readonly scriptEntries: readonly string[]
    readonly runReferences: readonly string[]
}

/** Collect non-empty, non-comment entries from every indented `scripts: |` YAML block. */
export function parseWorkflowScriptEntries(ciYaml: string): string[] {
    const entries: string[] = []
    const lines = ciYaml.split(/\r?\n/)
    let headerIndent: number | undefined

    for (const line of lines) {
        const trimmed = line.trim()

        if (headerIndent !== undefined) {
            if (trimmed === '') continue
            const indent = line.length - line.trimStart().length
            if (indent > headerIndent) {
                if (trimmed.startsWith('#')) continue
                const token = trimmed.split(/\s+/)[0] ?? ''
                if (token !== '' && !token.startsWith('#')) entries.push(token)
                continue
            }
            headerIndent = undefined
        }

        const match = line.match(/^(\s*)((?:-\s+)?)scripts:\s*\|[-+]?\s*$/)
        if (match !== null) {
            headerIndent = (match[1] ?? '').length + (match[2] ?? '').length
        }
    }

    return entries
}

/** Extract deduped, sorted `bun run <name>` references (skipping `--` flags). */
export function parseBunRunReferences(ciYaml: string): string[] {
    const references = new Set<string>()
    for (const match of ciYaml.matchAll(/\bbun run ([@A-Za-z0-9_:.-]+)/g)) {
        const name = match[1]
        if (name === undefined || name.startsWith('--')) continue
        references.add(name)
    }
    return [...references].sort()
}

function hasScript(
    packageScripts: CiWorkflowDocsInput['packageScripts'],
    name: string
): boolean {
    return Object.prototype.hasOwnProperty.call(packageScripts, name)
}

export function evaluateCiWorkflowDocs(
    input: CiWorkflowDocsInput
): CiWorkflowDocsResult {
    const scriptEntries = parseWorkflowScriptEntries(input.ciYaml)
    const runReferences = parseBunRunReferences(input.ciYaml)
    const violations: string[] = []

    for (const entry of scriptEntries) {
        if (!hasScript(input.packageScripts, entry)) {
            violations.push(
                `workflow script "${entry}" is missing from root package.json scripts`
            )
        }
    }

    for (const reference of runReferences) {
        if (!hasScript(input.packageScripts, reference)) {
            violations.push(
                `workflow bun run reference "${reference}" is missing from root package.json scripts`
            )
        }
    }

    for (const docPath of [
        RUNBOOK_PATH,
        ROADMAP_PATH,
        LEDGER_PATH,
        README_PATH,
    ]) {
        const content = input.docs[docPath]
        if (content === undefined) {
            violations.push(`missing required doc: ${docPath}`)
        } else if (content.trim() === '') {
            violations.push(`required doc is empty: ${docPath}`)
        }
    }

    const runbook = input.docs[RUNBOOK_PATH] ?? ''
    if (runbook.trim() !== '') {
        for (const token of REQUIRED_RUNBOOK_TOKENS) {
            if (!runbook.includes(token)) {
                violations.push(
                    `${RUNBOOK_PATH} is missing required token: ${token}`
                )
            }
        }
    }

    const readme = input.docs[README_PATH] ?? ''
    if (
        readme.trim() !== '' &&
        !readme.includes('runbooks/multi-worktree-pr-wave.md')
    ) {
        violations.push(
            `${README_PATH} does not link runbooks/multi-worktree-pr-wave.md`
        )
    }

    return { violations, scriptEntries, runReferences }
}

function readOptional(path: string): string | undefined {
    try {
        return readFileSync(path, 'utf8')
    } catch {
        return undefined
    }
}

function parsePackageScripts(
    raw: string | undefined
): Readonly<Record<string, string>> {
    if (raw === undefined) return {}
    try {
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null) return {}
        const scripts = (parsed as { scripts?: unknown }).scripts
        if (typeof scripts !== 'object' || scripts === null) return {}
        const result: Record<string, string> = {}
        for (const [key, value] of Object.entries(scripts)) {
            if (typeof value === 'string') result[key] = value
        }
        return result
    } catch {
        return {}
    }
}

export function checkWorkflowDocsAtRoot(rootDir: string): CiWorkflowDocsResult {
    const ciYaml = readOptional(join(rootDir, '.github/workflows/ci.yml'))
    const packageScripts = parsePackageScripts(
        readOptional(join(rootDir, 'package.json'))
    )
    const docs: Record<string, string | undefined> = {}
    for (const docPath of REQUIRED_DOC_PATHS) {
        docs[docPath] = readOptional(join(rootDir, docPath))
    }

    const result = evaluateCiWorkflowDocs({
        ciYaml: ciYaml ?? '',
        packageScripts,
        docs,
    })

    if (ciYaml === undefined) {
        return {
            ...result,
            violations: [
                'missing workflow: .github/workflows/ci.yml',
                ...result.violations,
            ],
        }
    }
    return result
}

function main(): number {
    const result = checkWorkflowDocsAtRoot(ROOT)
    if (result.violations.length > 0) {
        console.error(
            `FAIL: ci-workflow-docs — ${String(result.violations.length)} violation(s):`
        )
        for (const violation of result.violations) {
            console.error(`  - ${violation}`)
        }
        return 1
    }
    console.log(
        `PASS: ci-workflow-docs — ${String(result.scriptEntries.length)} workflow script entries, ${String(result.runReferences.length)} bun run references, wave docs present.`
    )
    return 0
}

if (import.meta.main) process.exit(main())
