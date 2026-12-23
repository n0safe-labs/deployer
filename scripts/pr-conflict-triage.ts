#!/usr/bin/env bun
/**
 * Triage likely merge conflicts between open PRs in a multi-worktree PR wave.
 *
 * Reads PR metadata either from a JSON file (`--input <path>`) or from
 * `gh pr list` and reports pairwise shared files, hot files, and PRs whose
 * GitHub `mergeable` flag is already `CONFLICTING`. Fully deterministic: no
 * timestamps, no clock reads.
 *
 * Usage:
 *   bun --bun scripts/pr-conflict-triage.ts [--input <path>] [--json] [--base <branch>]
 */
import { readFileSync } from 'node:fs'

export interface TriagePr {
    readonly number: number
    readonly title: string
    readonly headRefName: string
    readonly baseRefName?: string
    readonly mergeable?: string
    readonly files: readonly string[]
    readonly updatedAt?: string
}

export type ConflictSeverity = 'high' | 'medium' | 'low'

export interface ConflictPair {
    readonly left: number
    readonly right: number
    readonly leftBranch: string
    readonly rightBranch: string
    readonly sharedFiles: readonly string[]
    readonly sharedCount: number
    readonly severity: ConflictSeverity
}

export interface HotFile {
    readonly file: string
    readonly count: number
    readonly prs: readonly number[]
}

export interface TriageSummary {
    readonly prs: number
    readonly conflicting: number
    readonly overlappingPairs: number
    readonly high: number
    readonly medium: number
    readonly low: number
    readonly hotFiles: number
}

export interface TriageResult {
    readonly prs: readonly TriagePr[]
    readonly pairs: readonly ConflictPair[]
    readonly hotFiles: readonly HotFile[]
    readonly conflicting: readonly number[]
    readonly summary: TriageSummary
}

function compareText(left: string, right: string): number {
    if (left < right) return -1
    if (left > right) return 1
    return 0
}

function normalizePath(file: string): string {
    return file
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(
    record: Record<string, unknown>,
    field: string,
    where: string
): string {
    const value = record[field]
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`${where}.${field} must be a non-empty string`)
    }
    return value
}

function optionalString(
    record: Record<string, unknown>,
    field: string,
    where: string
): string | undefined {
    const value = record[field]
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') {
        throw new Error(`${where}.${field} must be a string when present`)
    }
    return value
}

function normalizeFiles(raw: unknown, where: string): string[] {
    if (!Array.isArray(raw)) {
        throw new Error(`${where}.files must be an array`)
    }
    const files = new Set<string>()
    for (let index = 0; index < raw.length; index += 1) {
        const entry: unknown = raw[index]
        let rawPath: unknown
        if (typeof entry === 'string') {
            rawPath = entry
        } else if (isRecord(entry)) {
            rawPath = entry.path
        } else {
            rawPath = undefined
        }
        if (typeof rawPath !== 'string' || rawPath.trim() === '') {
            throw new Error(
                `${where}.files[${String(index)}] must be a non-empty string or { path }`
            )
        }
        const normalized = normalizePath(rawPath)
        if (normalized === '') {
            throw new Error(
                `${where}.files[${String(index)}] must name a file path`
            )
        }
        files.add(normalized)
    }
    return [...files].sort(compareText)
}

/**
 * Validate and normalize raw `gh pr list` JSON (or `{ prs: [...] }`).
 * Throws an Error naming the offending field; never invents PRs.
 */
export function normalizePrList(input: unknown): TriagePr[] {
    const rawList: unknown = Array.isArray(input)
        ? input
        : isRecord(input) && Array.isArray(input.prs)
          ? input.prs
          : undefined
    if (rawList === undefined) {
        throw new Error('Expected an array of PRs or { prs: [...] }')
    }

    const seen = new Set<number>()
    const prs: TriagePr[] = []
    for (let index = 0; index < rawList.length; index += 1) {
        const item: unknown = rawList[index]
        const where = `prs[${String(index)}]`
        if (!isRecord(item)) {
            throw new Error(`${where} must be an object`)
        }
        const number = item.number
        if (
            typeof number !== 'number' ||
            !Number.isInteger(number) ||
            number <= 0
        ) {
            throw new Error(`${where}.number must be a positive integer`)
        }
        if (seen.has(number)) {
            throw new Error(`${where}.number duplicates PR #${String(number)}`)
        }
        seen.add(number)

        const title = requireString(item, 'title', where)
        const headRefName = requireString(item, 'headRefName', where)
        const baseRefName = optionalString(item, 'baseRefName', where)
        const mergeable = optionalString(item, 'mergeable', where)
        const updatedAt = optionalString(item, 'updatedAt', where)
        const files = normalizeFiles(item.files, where)

        prs.push({
            number,
            title,
            headRefName,
            ...(baseRefName === undefined ? {} : { baseRefName }),
            ...(mergeable === undefined ? {} : { mergeable }),
            files,
            ...(updatedAt === undefined ? {} : { updatedAt }),
        })
    }

    return prs.sort((left, right) => left.number - right.number)
}

/** Parse raw JSON text (array or `{ prs: [...] }`) and normalize it. */
export function parsePrInput(text: string): TriagePr[] {
    let parsed: unknown
    try {
        parsed = JSON.parse(text) as unknown
    } catch (error) {
        throw new Error(
            `Invalid PR JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error }
        )
    }
    return normalizePrList(parsed)
}

function severityFor(sharedCount: number): ConflictSeverity {
    if (sharedCount >= 3) return 'high'
    if (sharedCount === 2) return 'medium'
    return 'low'
}

/** Compute pairwise shared-file overlaps, hot files and conflicting PRs. */
export function triagePrConflicts(prs: readonly TriagePr[]): TriageResult {
    const normalized = [...prs]
        .map((pr) => ({
            ...pr,
            files: [...new Set(pr.files.map(normalizePath))].sort(compareText),
        }))
        .sort((left, right) => left.number - right.number)

    const fileToPrs = new Map<string, Set<number>>()
    for (const pr of normalized) {
        for (const file of pr.files) {
            const owners = fileToPrs.get(file) ?? new Set<number>()
            owners.add(pr.number)
            fileToPrs.set(file, owners)
        }
    }

    const pairs: ConflictPair[] = []
    for (let i = 0; i < normalized.length; i += 1) {
        const left = normalized[i]
        if (left === undefined) continue
        const leftFiles = new Set(left.files)
        for (let j = i + 1; j < normalized.length; j += 1) {
            const right = normalized[j]
            if (right === undefined) continue
            const sharedFiles = right.files
                .filter((file) => leftFiles.has(file))
                .sort(compareText)
            if (sharedFiles.length === 0) continue
            pairs.push({
                left: left.number,
                right: right.number,
                leftBranch: left.headRefName,
                rightBranch: right.headRefName,
                sharedFiles,
                sharedCount: sharedFiles.length,
                severity: severityFor(sharedFiles.length),
            })
        }
    }
    pairs.sort(
        (a, b) =>
            b.sharedCount - a.sharedCount ||
            a.left - b.left ||
            a.right - b.right
    )

    const hotFiles: HotFile[] = [...fileToPrs.entries()]
        .filter(([, owners]) => owners.size > 1)
        .map(([file, owners]) => {
            const sortedPrs = [...owners].sort((a, b) => a - b)
            return { file, count: sortedPrs.length, prs: sortedPrs }
        })
        .sort((a, b) => b.count - a.count || compareText(a.file, b.file))

    const conflicting = normalized
        .filter((pr) => pr.mergeable === 'CONFLICTING')
        .map((pr) => pr.number)
        .sort((a, b) => a - b)

    return {
        prs: normalized,
        pairs,
        hotFiles,
        conflicting,
        summary: {
            prs: normalized.length,
            conflicting: conflicting.length,
            overlappingPairs: pairs.length,
            high: pairs.filter((pair) => pair.severity === 'high').length,
            medium: pairs.filter((pair) => pair.severity === 'medium').length,
            low: pairs.filter((pair) => pair.severity === 'low').length,
            hotFiles: hotFiles.length,
        },
    }
}

function escapeCell(value: string): string {
    return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function formatSharedFiles(files: readonly string[]): string {
    return files.map((file) => `\`${escapeCell(file)}\``).join(', ')
}

/** Render a deterministic markdown report for a triage result. */
export function formatTriageReport(result: TriageResult): string {
    const { summary } = result
    const lines: string[] = [
        '# PR conflict triage',
        '',
        '## Summary',
        '',
        `- PRs: ${String(summary.prs)}`,
        `- Conflicting (mergeable=CONFLICTING): ${String(summary.conflicting)}`,
        `- Overlapping pairs: ${String(summary.overlappingPairs)}`,
        `- Severity: high ${String(summary.high)}, medium ${String(summary.medium)}, low ${String(summary.low)}`,
        `- Hot files: ${String(summary.hotFiles)}`,
        '',
        '## Overlapping pairs',
        '',
    ]

    if (result.pairs.length === 0) {
        lines.push('No overlapping pairs.')
    } else {
        lines.push(
            '| Left PR | Left branch | Right PR | Right branch | Shared | Severity | Shared files |',
            '| --- | --- | --- | --- | --- | --- | --- |'
        )
        for (const pair of result.pairs) {
            lines.push(
                `| #${String(pair.left)} | \`${escapeCell(pair.leftBranch)}\` | #${String(pair.right)} | \`${escapeCell(pair.rightBranch)}\` | ${String(pair.sharedCount)} | ${pair.severity} | ${formatSharedFiles(pair.sharedFiles)} |`
            )
        }
    }

    lines.push('', '## Hot files', '')
    if (result.hotFiles.length === 0) {
        lines.push('No hot files.')
    } else {
        lines.push('| File | PRs | Count |', '| --- | --- | --- |')
        for (const hot of result.hotFiles) {
            const prList = hot.prs
                .map((number) => `#${String(number)}`)
                .join(', ')
            lines.push(
                `| \`${escapeCell(hot.file)}\` | ${prList} | ${String(hot.count)} |`
            )
        }
    }

    lines.push('', '## Conflicting PRs', '')
    if (result.conflicting.length === 0) {
        lines.push('None.')
    } else {
        const byNumber = new Map(result.prs.map((pr) => [pr.number, pr]))
        for (const number of result.conflicting) {
            const pr = byNumber.get(number)
            lines.push(
                pr === undefined
                    ? `- #${String(number)}`
                    : `- #${String(number)} \`${escapeCell(pr.headRefName)}\` — ${escapeCell(pr.title)}`
            )
        }
    }

    return `${lines.join('\n')}\n`
}

export interface CliOptions {
    readonly input?: string
    readonly json: boolean
    readonly base?: string
    readonly help?: boolean
}

/** Parse CLI arguments; returns undefined on malformed input. */
export function parseArgs(argv: readonly string[]): CliOptions | undefined {
    let input: string | undefined
    let base: string | undefined
    let json = false
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i] ?? ''
        if (arg === '--json') {
            json = true
        } else if (arg === '--help' || arg === '-h') {
            return { json, help: true }
        } else if (arg === '--input' || arg === '--base') {
            const value = argv[i + 1]
            if (value === undefined || value === '' || value.startsWith('--')) {
                return undefined
            }
            if (arg === '--input') input = value
            else base = value
            i += 1
        } else if (arg.startsWith('--input=') || arg.startsWith('--base=')) {
            const value = arg.slice(arg.indexOf('=') + 1)
            if (value === '') return undefined
            if (arg.startsWith('--input=')) input = value
            else base = value
        } else {
            return undefined
        }
    }
    return {
        json,
        ...(input === undefined ? {} : { input }),
        ...(base === undefined ? {} : { base }),
    }
}

export function usage(): string {
    return 'Usage: bun --bun scripts/pr-conflict-triage.ts [--input <path>] [--json] [--base <branch>]'
}

export type CommandRunner = (args: readonly string[]) => {
    readonly ok: boolean
    readonly stdout: string
    readonly error?: string
}

/** Default runner: `gh pr list` via Bun.spawnSync; explicit failure on error. */
export function runGhPrList(
    args: readonly string[],
    cwd: string = process.cwd()
): { readonly ok: boolean; readonly stdout: string; readonly error?: string } {
    if (typeof Bun === 'undefined') {
        return {
            ok: false,
            stdout: '',
            error: 'Bun runtime is required to invoke gh pr list',
        }
    }
    let result: ReturnType<typeof Bun.spawnSync>
    try {
        result = Bun.spawnSync({
            cmd: ['gh', ...args],
            cwd,
            stdout: 'pipe',
            stderr: 'pipe',
        })
    } catch (error) {
        return {
            ok: false,
            stdout: '',
            error: `gh is unavailable: ${error instanceof Error ? error.message : String(error)}`,
        }
    }
    const stdout = result.stdout.toString()
    const stderr = result.stderr.toString().trim()
    if (result.exitCode !== 0) {
        return {
            ok: false,
            stdout,
            error:
                stderr === ''
                    ? `gh ${args.join(' ')} exited ${String(result.exitCode)}`
                    : `gh ${args.join(' ')} exited ${String(result.exitCode)}: ${stderr}`,
        }
    }
    return { ok: true, stdout }
}

export interface MainDeps {
    readonly runGh?: CommandRunner
    readonly readFile?: (path: string) => string
    readonly stdout?: (text: string) => void
    readonly stderr?: (text: string) => void
}

function loadPrs(options: CliOptions, deps: MainDeps): TriagePr[] {
    const readFile =
        deps.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
    if (options.input !== undefined) {
        let text: string
        try {
            text = readFile(options.input)
        } catch (error) {
            throw new Error(
                `Cannot read --input ${options.input}: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error }
            )
        }
        return parsePrInput(text)
    }

    const args = [
        'pr',
        'list',
        '--state',
        'open',
        '--limit',
        '100',
        '--json',
        'number,title,headRefName,baseRefName,mergeable,files',
        ...(options.base === undefined ? [] : ['--base', options.base]),
    ]
    const runGh =
        deps.runGh ?? ((ghArgs: readonly string[]) => runGhPrList(ghArgs))
    const result = runGh(args)
    if (!result.ok) {
        throw new Error(
            `gh pr list failed: ${result.error ?? 'unknown error'}. Pass --input <path> to triage a local JSON file.`
        )
    }
    return parsePrInput(result.stdout)
}

export function main(argv: readonly string[], deps: MainDeps = {}): number {
    const out = deps.stdout ?? ((text: string) => console.log(text))
    const err = deps.stderr ?? ((text: string) => console.error(text))
    const options = parseArgs(argv)
    if (options === undefined) {
        err(usage())
        return 2
    }
    if (options.help === true) {
        out(usage())
        return 0
    }

    let prs: TriagePr[]
    try {
        prs = loadPrs(options, deps)
    } catch (error) {
        err(error instanceof Error ? error.message : String(error))
        return 1
    }

    const result = triagePrConflicts(prs)
    out(
        options.json
            ? JSON.stringify(result, null, 2)
            : formatTriageReport(result).replace(/\n$/, '')
    )
    return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
