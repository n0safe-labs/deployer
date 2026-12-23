#!/usr/bin/env bun
/**
 * Pagination cursor / batch-size limit audit.
 *
 * Scans zod contract modules under `packages/contracts/*\/modules/**` (non-spec)
 * plus the framework oRPC pagination builder for fields named `batchSize` or
 * `cursor`. A field is bounded when its zod expression carries `.max(...)`.
 *
 * KNOWN_UNBOUNDED is a ratchet of legacy unbounded fields, keyed by
 * `<repo-relative file>#<field>` with a reason. Any new unbounded field fails
 * the audit. A baseline entry that no longer matches an observed field is
 * reported as stale (reported, not failing) so the ratchet can shrink.
 *
 * Usage: `bun --bun scripts/audit-pagination-limits.ts`
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

const CONTRACTS_ROOT = 'packages/contracts'
const PAGINATION_BUILDER =
    'packages/transport/orpc/src/operations/zod/utils/pagination.ts'

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage'])
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

export type PaginationField = 'batchSize' | 'cursor'

export interface PaginationAuditFile {
    readonly file: string
    readonly content: string
}

export interface PaginationFinding {
    readonly file: string
    readonly field: PaginationField
    readonly line: number
}

export interface PaginationAuditSummary {
    readonly scannedFiles: number
    readonly boundedFields: number
    readonly unboundedFields: number
}

export interface PaginationAuditResult {
    readonly findings: readonly PaginationFinding[]
    readonly unexpected: readonly PaginationFinding[]
    readonly stale: readonly string[]
    readonly summary: PaginationAuditSummary
}

/**
 * Legacy unbounded `batchSize` / `cursor` fields, keyed `<file>#<field>`.
 * Every entry is debt: bound the field (or remove it) and delete the entry.
 */
export const KNOWN_UNBOUNDED: Readonly<Record<string, string>> = {
    'packages/contracts/runtime/modules/deployment/stream.ts#cursor':
        'streamEventMetaShape output cursor (line ~23) plus legacy numeric replay query cursor (line ~241); both unbounded event-stream protocol fields',
    'packages/contracts/runtime/modules/docker/security/scanning/images/history.ts#cursor':
        'legacy input cursor (z.string().min(1).optional()) on the docker image scan history query; bounded page size via limit, cursor string length not capped',
    'packages/contracts/bff/modules/builds/service-build.ts#cursor':
        'legacy input cursor (z.string().optional()) on the service build runs query; bounded page size via limit, cursor length not capped',
    'packages/contracts/bff/modules/fleet/fleet.ts#cursor':
        'legacy input cursor (z.string().min(1).optional()) on the fleet image scan history query; bounded page size via limit, cursor length not capped',
    'packages/contracts/runtime-app/modules/databases/index.ts#cursor':
        'legacy input cursor (z.string().optional()) on the runtime database credentials list query; bounded page size via limit, cursor length not capped',
    'packages/contracts/runtime-app/modules/metrics/index.ts#cursor':
        'output cursor (z.string()) on runtime metric stream sample/end schemas; opaque server-produced token, not a caller input',
    'packages/contracts/runtime-app/modules/logs/index.ts#cursor':
        'output nullable cursor (z.string().nullable()) on runtime log tail end event; opaque server-produced token, not a caller input',
    'packages/contracts/runtime-app/modules/collectors/schemas.ts#cursor':
        'metric collector state record cursor (z.record(z.string(), z.unknown()).nullable().optional()); persisted checkpoint state, not a request page limit',
    'packages/contracts/runtime/modules/log-drains.ts#batchSize':
        'log drain response schema fields (delivery batch count and drain batchSize config, lines ~115/~139); stored config/telemetry outputs, not a request page limit',
    'packages/transport/orpc/src/operations/zod/utils/pagination.ts#cursor':
        'framework-generated optional cursor schema (shape.cursor = z.string().optional()) in createPaginationSchema/createPaginationConfigSchema; legacy opaque cursor with no length cap',
}

function normalizePath(file: string): string {
    return file.replace(/\\/g, '/').replace(/^\.\//, '')
}

function lineOf(source: string, index: number): number {
    let line = 1
    for (
        let cursor = 0;
        cursor < index && cursor < source.length;
        cursor += 1
    ) {
        if (source[cursor] === '\n') line += 1
    }
    return line
}

/** Comments blanked out, offsets and newlines preserved. Strings are kept. */
function blankComments(source: string): string {
    let out = ''
    let quote: string | null = null
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i] ?? ''
        const next = source[i + 1] ?? ''
        if (quote !== null) {
            out += char
            if (char === '\\') {
                out += next
                i += 1
            } else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            out += char
            continue
        }
        if (char === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') {
                out += ' '
                i += 1
            }
            out += '\n'
            continue
        }
        if (char === '/' && next === '*') {
            while (
                i < source.length &&
                !(source[i] === '*' && source[i + 1] === '/')
            ) {
                out += source[i] === '\n' ? '\n' : ' '
                i += 1
            }
            out += '  '
            i += 1
            continue
        }
        out += char
    }
    return out
}

/**
 * Extract a field expression starting at `startIndex` (the first character
 * after `:` or `=`). Supports multiline chains; stops at a top-level comma,
 * closing brace/bracket/paren, semicolon, or (with `stopAtNewline`) newline.
 */
export function extractFieldExpression(
    source: string,
    startIndex: number,
    options: { readonly stopAtNewline?: boolean } = {}
): string {
    let out = ''
    let paren = 0
    let bracket = 0
    let brace = 0
    let quote: string | null = null

    for (let i = startIndex; i < source.length; i += 1) {
        const char = source[i] ?? ''
        if (quote !== null) {
            out += char
            if (char === '\\') {
                out += source[i + 1] ?? ''
                i += 1
            } else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            out += char
            continue
        }
        const atTop = paren === 0 && bracket === 0 && brace === 0
        if (
            atTop &&
            (char === ',' ||
                char === '}' ||
                char === ')' ||
                char === ']' ||
                char === ';')
        ) {
            break
        }
        if (atTop && options.stopAtNewline === true && char === '\n') break
        if (char === '(') paren += 1
        else if (char === ')') paren -= 1
        else if (char === '[') bracket += 1
        else if (char === ']') bracket -= 1
        else if (char === '{') brace += 1
        else if (char === '}') brace -= 1
        out += char
    }

    return out.trim()
}

interface DetectedField {
    readonly field: PaginationField
    readonly line: number
    readonly bounded: boolean
}

/** True when `index` falls inside a string literal on its line. */
function insideStringOnLine(source: string, index: number): boolean {
    const lineStart = source.lastIndexOf('\n', index - 1) + 1
    let quote: string | null = null
    for (let i = lineStart; i < index; i += 1) {
        const char = source[i] ?? ''
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
        } else if (char === '"' || char === "'" || char === '`') {
            quote = char
        }
    }
    return quote !== null
}

function detectFields(content: string): readonly DetectedField[] {
    const blanked = blankComments(content)
    const detected: DetectedField[] = []
    const propertyPattern = /\b(batchSize|cursor)\s*:/g

    for (const match of blanked.matchAll(propertyPattern)) {
        const start = match.index ?? 0
        const before = start > 0 ? (blanked[start - 1] ?? '') : ''
        if (before === '.' || /[\w$]/.test(before)) continue
        if (insideStringOnLine(blanked, start)) continue
        const lineStart = blanked.lastIndexOf('\n', start - 1) + 1
        const prefix = blanked.slice(lineStart, start)
        if (
            /\b(?:let|const|var|type|interface|enum)\s+$/.test(prefix) ||
            /^\s*(?:readonly|public|private|protected)\s+$/.test(prefix)
        ) {
            continue
        }
        const field = match[1] as PaginationField
        const expression = extractFieldExpression(
            blanked,
            start + match[0].length
        )
        if (expression.length === 0) continue
        detected.push({
            field,
            line: lineOf(blanked, start),
            bounded: /\.max\s*\(/.test(expression),
        })
    }

    const assignmentPattern = /\b[A-Za-z_$][\w$]*\.(batchSize|cursor)\s*=/g
    for (const match of blanked.matchAll(assignmentPattern)) {
        const start = match.index ?? 0
        if (insideStringOnLine(blanked, start)) continue
        const field = match[1] as PaginationField
        const expression = extractFieldExpression(
            blanked,
            start + match[0].length,
            { stopAtNewline: true }
        )
        if (expression.length === 0) continue
        detected.push({
            field,
            line: lineOf(blanked, start),
            bounded: /\.max\s*\(/.test(expression),
        })
    }

    return detected.sort(
        (a, b) => a.line - b.line || a.field.localeCompare(b.field)
    )
}

function hasOwn(
    record: Readonly<Record<string, string>>,
    key: string
): boolean {
    return Object.prototype.hasOwnProperty.call(record, key)
}

function findingKey(finding: PaginationFinding): string {
    return `${finding.file}#${finding.field}`
}

/**
 * Pure pagination-limit audit over supplied sources. `findings` are the
 * unbounded fields (both baseline-suppressed and unexpected); `unexpected`
 * are findings whose `<file>#<field>` key is absent from `baseline`; `stale`
 * lists baseline keys not observed in any finding. Stale entries are reported
 * but do not fail the audit.
 */
export function auditPaginationLimits(
    files: readonly PaginationAuditFile[],
    baseline: Readonly<Record<string, string>> = KNOWN_UNBOUNDED
): PaginationAuditResult {
    const findings: PaginationFinding[] = []
    let boundedFields = 0
    let unboundedFields = 0

    for (const source of files) {
        const file = normalizePath(source.file)
        for (const detected of detectFields(source.content)) {
            if (detected.bounded) {
                boundedFields += 1
                continue
            }
            unboundedFields += 1
            findings.push({
                file,
                field: detected.field,
                line: detected.line,
            })
        }
    }

    findings.sort(
        (a, b) =>
            a.file.localeCompare(b.file) ||
            a.line - b.line ||
            a.field.localeCompare(b.field)
    )

    const observedKeys = new Set(findings.map(findingKey))
    const unexpected = findings.filter(
        (finding) => !hasOwn(baseline, findingKey(finding))
    )
    const stale = Object.keys(baseline)
        .filter((key) => !observedKeys.has(key))
        .sort()

    return {
        findings,
        unexpected,
        stale,
        summary: {
            scannedFiles: files.length,
            boundedFields,
            unboundedFields,
        },
    }
}

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (
            path.endsWith('.ts') &&
            !path.endsWith('.d.ts') &&
            !TEST_FILE.test(path)
        ) {
            out.push(path)
        }
    }
    return out
}

function readAuditFiles(root: string = ROOT): readonly PaginationAuditFile[] {
    const contractsDir = join(root, CONTRACTS_ROOT)
    const entries = readdirSync(contractsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()

    const paths: string[] = []
    for (const name of entries) {
        const modulesDir = join(contractsDir, name, 'modules')
        const isDir = (() => {
            try {
                return statSync(modulesDir).isDirectory()
            } catch {
                return false
            }
        })()
        if (!isDir) continue
        paths.push(...walk(modulesDir))
    }

    const builderPath = join(root, PAGINATION_BUILDER)
    if (!statSync(builderPath).isFile()) {
        throw new Error(`missing pagination builder: ${PAGINATION_BUILDER}`)
    }
    paths.push(builderPath)

    return paths
        .map((path) => relative(root, path).split(sep).join('/'))
        .sort()
        .map((file) => ({
            file,
            content: readFileSync(join(root, file), 'utf8'),
        }))
}

function main(): number {
    let files: readonly PaginationAuditFile[]
    try {
        files = readAuditFiles()
    } catch (error) {
        console.error(
            `FAIL: pagination-limit audit could not read repository sources: ${error instanceof Error ? error.message : String(error)}`
        )
        return 1
    }

    const result = auditPaginationLimits(files, KNOWN_UNBOUNDED)
    const { summary } = result

    console.log(
        `Pagination-limit audit: scanned ${String(summary.scannedFiles)} file(s), ${String(summary.boundedFields)} bounded field(s), ${String(summary.unboundedFields)} unbounded field(s).`
    )
    console.log('Findings:')
    for (const finding of result.findings) {
        const key = findingKey(finding)
        const status = hasOwn(KNOWN_UNBOUNDED, key) ? 'known' : 'UNEXPECTED'
        console.log(
            `  ${finding.file}:${String(finding.line)} ${finding.field} [${status}]`
        )
    }

    if (result.unexpected.length > 0) {
        console.error(
            `\nFAIL: ${String(result.unexpected.length)} unexpected unbounded pagination field(s) outside KNOWN_UNBOUNDED:`
        )
        for (const finding of result.unexpected) {
            console.error(
                `  ${finding.file}:${String(finding.line)} ${finding.field}`
            )
        }
    }

    if (result.stale.length > 0) {
        console.log(
            `\nStale KNOWN_UNBOUNDED baseline entries (reported, not failing):`
        )
        for (const key of result.stale) {
            console.log(`  ${key} — ${KNOWN_UNBOUNDED[key] ?? ''}`)
        }
    }

    if (result.unexpected.length > 0) return 1

    console.log(
        `PASS: pagination-limit audit — no unbounded fields outside KNOWN_UNBOUNDED (${String(Object.keys(KNOWN_UNBOUNDED).length)} known baseline entries).`
    )
    return 0
}

if (import.meta.main) process.exit(main())
