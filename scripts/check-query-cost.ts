#!/usr/bin/env bun
/**
 * Query-cost guard for paginated runtime/database lists.
 *
 * Every `.withPagination({...})` block and inline `limit: z...` field in the
 * runtime database and deployment contract modules must carry a hard numeric
 * ceiling no greater than MAX_QUERY_PAGE_LIMIT. The shared runtime filter
 * builder must keep clamping caller input to a ceiling <= MAX_QUERY_PAGE_LIMIT,
 * and the two paginated list repositories must keep routing through the
 * builder's `.pagination(` helper.
 *
 * Known legacy unbounded response-shape fields are ratcheted in
 * KNOWN_UNBOUNDED_LIMITS. The list is debt, not permission: remove an entry
 * when the response field becomes bounded (or leaves the module).
 *
 * Usage: `bun --bun scripts/check-query-cost.ts`
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

export const MAX_QUERY_PAGE_LIMIT = 500

const CONTRACT_DIRS = [
    'packages/contracts/runtime/modules/database',
    'packages/contracts/runtime/modules/deployment',
] as const

const BUILDER_FILE =
    'apps/api/shared/src/core/utils/drizzle-filter/drizzle-filter.utils.ts'

const PAGINATED_REPOSITORIES = [
    {
        file: 'apps/api/tier/runtime/src/modules/database/repositories/managed-database.repository.ts',
        method: 'list',
    },
    {
        file: 'apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts',
        method: 'findStreamMany',
    },
] as const

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage'])
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

/**
 * Legacy unbounded `limit` response fields, keyed by `<repo-relative file>#limit`.
 * Each entry states why it is not a query page size. Never add a new entry for
 * a request page limit; bound the contract field instead.
 */
export const KNOWN_UNBOUNDED_LIMITS: Readonly<Record<string, string>> = {
    'packages/contracts/runtime/modules/deployment/queue.ts#limit':
        'deploymentQueueConcurrencySchema response field: per-project concurrency cap in the live queue status payload, not a caller-controlled query page size (line ~31)',
}

export interface ContractFile {
    readonly file: string
    readonly content: string
}

export interface RepositorySource {
    readonly file: string
    readonly content: string
}

export type PaginationLimitKey = 'defaultLimit' | 'maxLimit' | 'minLimit'

export interface PaginationConfig {
    /** Line of the `.withPagination(` call. */
    readonly line: number
    /** Present numeric value, or null when absent or not a numeric literal. */
    readonly defaultLimit: number | null
    readonly maxLimit: number | null
    readonly minLimit: number | null
    /** Keys that appear in the block, including non-numeric values. */
    readonly present: readonly PaginationLimitKey[]
    readonly propertyLines: Readonly<
        Partial<Record<PaginationLimitKey, number>>
    >
}

export interface InlineLimitField {
    readonly line: number
    readonly expression: string
}

export type QueryCostViolationCode =
    | 'CONTRACT_DIRECTORY_MISSING'
    | 'CONTRACT_DIRECTORY_EMPTY'
    | 'CONTRACT_FILES_MISSING'
    | 'PAGINATION_MAX_LIMIT_MISSING'
    | 'PAGINATION_MAX_LIMIT_INVALID'
    | 'PAGINATION_DEFAULT_LIMIT_MISSING'
    | 'PAGINATION_DEFAULT_LIMIT_INVALID'
    | 'PAGINATION_MIN_LIMIT_INVALID'
    | 'INLINE_LIMIT_MAX_MISSING'
    | 'INLINE_LIMIT_MAX_INVALID'
    | 'INLINE_LIMIT_DEFAULT_INVALID'
    | 'INLINE_LIMIT_MIN_INVALID'
    | 'BUILDER_SOURCE_MISSING'
    | 'BUILDER_MAX_LIMIT_MISSING'
    | 'BUILDER_MAX_LIMIT_INVALID'
    | 'BUILDER_CLAMP_MISSING'
    | 'REPOSITORY_SOURCE_MISSING'
    | 'REPOSITORY_METHOD_MISSING'
    | 'REPOSITORY_PAGINATION_MISSING'

export interface QueryCostViolation {
    readonly file: string
    readonly line: number
    readonly code: QueryCostViolationCode
    readonly message: string
}

export interface QueryCostInput {
    readonly files: readonly ContractFile[]
    readonly builderSource?: string | null
    readonly repoSources?: readonly RepositorySource[]
    readonly extraViolations?: readonly QueryCostViolation[]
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

/** Index of the closing brace matching the opening brace at `openIndex`. */
function findMatchingBrace(source: string, openIndex: number): number {
    let depth = 0
    let quote: string | null = null
    for (let i = openIndex; i < source.length; i += 1) {
        const char = source[i] ?? ''
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            continue
        }
        if (char === '{') depth += 1
        else if (char === '}') {
            depth -= 1
            if (depth === 0) return i
        }
    }
    return -1
}

function parseNumericLiteral(raw: string): number | null {
    const trimmed = raw.trim()
    if (!/^\d[\d_]*$/.test(trimmed)) return null
    const value = Number(trimmed.replace(/_/g, ''))
    return Number.isSafeInteger(value) ? value : null
}

/**
 * Extract `defaultLimit`, `maxLimit`, and `minLimit` from every
 * `.withPagination({ ... })` block in a contract source.
 */
export function parsePaginationConfigs(
    source: string
): readonly PaginationConfig[] {
    const blanked = blankComments(source)
    const configs: PaginationConfig[] = []
    const pattern = /\.withPagination\s*\(\s*\{/g

    for (const match of blanked.matchAll(pattern)) {
        const start = match.index ?? 0
        const openBrace = start + match[0].lastIndexOf('{')
        const closeBrace = findMatchingBrace(blanked, openBrace)
        if (closeBrace < 0) continue
        const blockStart = openBrace + 1
        const block = blanked.slice(blockStart, closeBrace)
        const values: Record<PaginationLimitKey, number | null> = {
            defaultLimit: null,
            maxLimit: null,
            minLimit: null,
        }
        const present: PaginationLimitKey[] = []
        const propertyLines: Partial<Record<PaginationLimitKey, number>> = {}
        const propertyPattern =
            /\b(defaultLimit|maxLimit|minLimit)\s*:\s*([^,\n}]+)/g

        for (const property of block.matchAll(propertyPattern)) {
            const key = property[1] as PaginationLimitKey
            if (!present.includes(key)) present.push(key)
            values[key] = parseNumericLiteral(property[2] ?? '')
            propertyLines[key] = lineOf(
                blanked,
                blockStart + (property.index ?? 0)
            )
        }

        configs.push({
            line: lineOf(blanked, start),
            defaultLimit: values.defaultLimit,
            maxLimit: values.maxLimit,
            minLimit: values.minLimit,
            present,
            propertyLines,
        })
    }

    return configs
}

/**
 * Extract the expression of a field starting at `startIndex` (the first
 * character after `:` or `=`). Stops at a top-level comma or closing brace, or
 * at a top-level newline/semicolon when `stopAtNewline` is set.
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

/**
 * Extract inline `limit: <zod expr>` fields from a contract source. Numeric
 * `.default({ limit: 20 })` values are not zod expressions and are skipped.
 */
export function parseInlineLimitFields(
    source: string
): readonly InlineLimitField[] {
    const blanked = blankComments(source)
    const fields: InlineLimitField[] = []
    const pattern = /\blimit\s*:/g

    for (const match of blanked.matchAll(pattern)) {
        const start = match.index ?? 0
        const before = start > 0 ? (blanked[start - 1] ?? '') : ''
        if (before === '.' || /[\w$]/.test(before)) continue
        const expression = extractFieldExpression(
            blanked,
            start + match[0].length
        )
        if (expression.length === 0) continue
        if (!/^(?:z|zod)\b/.test(expression)) continue
        fields.push({ line: lineOf(blanked, start), expression })
    }

    return fields
}

function numericCallArgument(
    expression: string,
    method: 'max' | 'min' | 'default'
): { readonly found: boolean; readonly value: number | null } {
    const match = new RegExp(`\\.${method}\\s*\\(\\s*([^)]*)\\)`).exec(
        expression
    )
    if (!match) return { found: false, value: null }
    return { found: true, value: parseNumericLiteral(match[1] ?? '') }
}

function evaluatePaginationConfig(
    file: string,
    config: PaginationConfig
): readonly QueryCostViolation[] {
    const violations: QueryCostViolation[] = []
    const maxLine = config.propertyLines.maxLimit ?? config.line
    const defaultLine = config.propertyLines.defaultLimit ?? config.line
    const minLine = config.propertyLines.minLimit ?? config.line

    let maxLimit: number | null = null
    if (!config.present.includes('maxLimit')) {
        violations.push({
            file,
            line: config.line,
            code: 'PAGINATION_MAX_LIMIT_MISSING',
            message: '.withPagination() must declare maxLimit',
        })
    } else if (
        config.maxLimit === null ||
        config.maxLimit < 1 ||
        config.maxLimit > MAX_QUERY_PAGE_LIMIT
    ) {
        violations.push({
            file,
            line: maxLine,
            code: 'PAGINATION_MAX_LIMIT_INVALID',
            message: `.withPagination() maxLimit must be an integer in 1..${String(MAX_QUERY_PAGE_LIMIT)}`,
        })
    } else {
        maxLimit = config.maxLimit
    }

    if (!config.present.includes('defaultLimit')) {
        violations.push({
            file,
            line: config.line,
            code: 'PAGINATION_DEFAULT_LIMIT_MISSING',
            message: '.withPagination() must declare defaultLimit',
        })
    } else if (
        config.defaultLimit === null ||
        config.defaultLimit < 1 ||
        (maxLimit !== null && config.defaultLimit > maxLimit)
    ) {
        violations.push({
            file,
            line: defaultLine,
            code: 'PAGINATION_DEFAULT_LIMIT_INVALID',
            message:
                maxLimit === null
                    ? '.withPagination() defaultLimit must be a positive integer'
                    : `.withPagination() defaultLimit must be in 1..maxLimit (${String(maxLimit)})`,
        })
    }

    if (config.present.includes('minLimit')) {
        if (
            config.minLimit === null ||
            config.minLimit < 1 ||
            (maxLimit !== null && config.minLimit > maxLimit)
        ) {
            violations.push({
                file,
                line: minLine,
                code: 'PAGINATION_MIN_LIMIT_INVALID',
                message:
                    maxLimit === null
                        ? '.withPagination() minLimit must be a positive integer'
                        : `.withPagination() minLimit must be in 1..maxLimit (${String(maxLimit)})`,
            })
        }
    }

    return violations
}

function evaluateInlineLimit(
    file: string,
    field: InlineLimitField
): readonly QueryCostViolation[] {
    const violations: QueryCostViolation[] = []
    const normalizedFile = normalizePath(file)
    const allowed = Object.prototype.hasOwnProperty.call(
        KNOWN_UNBOUNDED_LIMITS,
        `${normalizedFile}#limit`
    )
    const max = numericCallArgument(field.expression, 'max')

    if (!max.found) {
        if (!allowed) {
            violations.push({
                file: normalizedFile,
                line: field.line,
                code: 'INLINE_LIMIT_MAX_MISSING',
                message:
                    'inline limit must declare .max(N); only KNOWN_UNBOUNDED_LIMITS response fields are exempt',
            })
        }
        return violations
    }

    if (max.value === null) {
        violations.push({
            file: normalizedFile,
            line: field.line,
            code: 'INLINE_LIMIT_MAX_INVALID',
            message: 'inline limit .max(N) must use a numeric literal ceiling',
        })
        return violations
    }

    const limit = max.value
    if (limit < 1 || limit > MAX_QUERY_PAGE_LIMIT) {
        violations.push({
            file: normalizedFile,
            line: field.line,
            code: 'INLINE_LIMIT_MAX_INVALID',
            message: `inline limit max (${String(limit)}) must be in 1..${String(MAX_QUERY_PAGE_LIMIT)}`,
        })
    }

    const min = numericCallArgument(field.expression, 'min')
    if (min.found && min.value !== null) {
        if (min.value < 1 || min.value > limit) {
            violations.push({
                file: normalizedFile,
                line: field.line,
                code: 'INLINE_LIMIT_MIN_INVALID',
                message: `inline limit min (${String(min.value)}) must be in 1..max (${String(limit)})`,
            })
        }
    }

    const fallback = numericCallArgument(field.expression, 'default')
    if (fallback.found && fallback.value !== null) {
        if (fallback.value < 1 || fallback.value > limit) {
            violations.push({
                file: normalizedFile,
                line: field.line,
                code: 'INLINE_LIMIT_DEFAULT_INVALID',
                message: `inline limit default (${String(fallback.value)}) must be in 1..max (${String(limit)})`,
            })
        }
    }

    return violations
}

function evaluateBuilder(
    builderSource: string | null | undefined
): readonly QueryCostViolation[] {
    const file = BUILDER_FILE
    if (
        builderSource === null ||
        builderSource === undefined ||
        builderSource.trim().length === 0
    ) {
        return [
            {
                file,
                line: 1,
                code: 'BUILDER_SOURCE_MISSING',
                message: `missing shared runtime filter builder source at ${BUILDER_FILE}`,
            },
        ]
    }

    const violations: QueryCostViolation[] = []
    const exportPattern =
        /export\s+const\s+PAGINATION_MAX_LIMIT\s*(?::\s*number\s*)?=\s*([^\n;]+)/
    const exportMatch = exportPattern.exec(builderSource)
    if (!exportMatch) {
        violations.push({
            file,
            line: 1,
            code: 'BUILDER_MAX_LIMIT_MISSING',
            message:
                'PAGINATION_MAX_LIMIT must be exported from the shared runtime filter builder',
        })
    } else {
        const value = parseNumericLiteral(exportMatch[1] ?? '')
        if (value === null || value < 1 || value > MAX_QUERY_PAGE_LIMIT) {
            violations.push({
                file,
                line: lineOf(builderSource, exportMatch.index ?? 0),
                code: 'BUILDER_MAX_LIMIT_INVALID',
                message: `PAGINATION_MAX_LIMIT must be an integer in 1..${String(MAX_QUERY_PAGE_LIMIT)}`,
            })
        }
    }

    const fnPattern = /\bfunction\s+validateLimit\s*\([^)]*\)[^{]*\{/
    const fnMatch = fnPattern.exec(builderSource)
    if (!fnMatch) {
        violations.push({
            file,
            line: 1,
            code: 'BUILDER_CLAMP_MISSING',
            message:
                'validateLimit must clamp caller input with Math.min(value, PAGINATION_MAX_LIMIT)',
        })
    } else {
        const openBrace = (fnMatch.index ?? 0) + fnMatch[0].length - 1
        const closeBrace = findMatchingBrace(builderSource, openBrace)
        const body =
            closeBrace > openBrace
                ? builderSource.slice(openBrace, closeBrace + 1)
                : ''
        const normalized = body.replace(/\s+/g, '')
        if (!normalized.includes('Math.min(value,PAGINATION_MAX_LIMIT)')) {
            violations.push({
                file,
                line: lineOf(builderSource, fnMatch.index ?? 0),
                code: 'BUILDER_CLAMP_MISSING',
                message:
                    'validateLimit must clamp caller input with Math.min(value, PAGINATION_MAX_LIMIT)',
            })
        }
    }

    return violations
}

function evaluateRepositories(
    repoSources: readonly RepositorySource[] | undefined
): readonly QueryCostViolation[] {
    const violations: QueryCostViolation[] = []
    const sources = repoSources ?? []

    for (const expected of PAGINATED_REPOSITORIES) {
        const source = sources.find(
            (candidate) => normalizePath(candidate.file) === expected.file
        )
        if (!source) {
            violations.push({
                file: expected.file,
                line: 1,
                code: 'REPOSITORY_SOURCE_MISSING',
                message: `missing paginated repository source at ${expected.file}`,
            })
            continue
        }
        if (!new RegExp(`\\b${expected.method}\\s*\\(`).test(source.content)) {
            violations.push({
                file: expected.file,
                line: 1,
                code: 'REPOSITORY_METHOD_MISSING',
                message: `${expected.method}() must stay on the paginated list repository`,
            })
        }
        if (!source.content.includes('.pagination(')) {
            violations.push({
                file: expected.file,
                line: 1,
                code: 'REPOSITORY_PAGINATION_MISSING',
                message: `${expected.method}() must keep calling the builder's .pagination(...)`,
            })
        }
    }

    return violations
}

/**
 * Pure query-cost evaluation over supplied contract/repository sources.
 * Missing sources are violations, never healthy. Violations are sorted by
 * file, line, code, and message.
 */
export function evaluateQueryCost(
    input: QueryCostInput
): readonly QueryCostViolation[] {
    const violations: QueryCostViolation[] = [...(input.extraViolations ?? [])]

    if (input.files.length === 0) {
        violations.push({
            file: CONTRACT_DIRS[0],
            line: 1,
            code: 'CONTRACT_FILES_MISSING',
            message:
                'no runtime database/deployment contract files were supplied to the query-cost guard',
        })
    }

    for (const contract of input.files) {
        const file = normalizePath(contract.file)
        if (TEST_FILE.test(file)) continue
        for (const config of parsePaginationConfigs(contract.content)) {
            violations.push(...evaluatePaginationConfig(file, config))
        }
        for (const field of parseInlineLimitFields(contract.content)) {
            violations.push(...evaluateInlineLimit(file, field))
        }
    }

    violations.push(...evaluateBuilder(input.builderSource))
    violations.push(...evaluateRepositories(input.repoSources))

    return violations.sort(
        (a, b) =>
            a.file.localeCompare(b.file) ||
            a.line - b.line ||
            a.code.localeCompare(b.code) ||
            a.message.localeCompare(b.message)
    )
}

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (path.endsWith('.ts') && !TEST_FILE.test(path)) out.push(path)
    }
    return out
}

function readRepoInputs(root: string = ROOT): {
    readonly files: ContractFile[]
    readonly builderSource: string | undefined
    readonly repoSources: RepositorySource[]
    readonly extraViolations: QueryCostViolation[]
} {
    const files: ContractFile[] = []
    const extraViolations: QueryCostViolation[] = []

    for (const dir of CONTRACT_DIRS) {
        const absolute = join(root, dir)
        if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
            extraViolations.push({
                file: dir,
                line: 1,
                code: 'CONTRACT_DIRECTORY_MISSING',
                message: `missing contract directory ${dir}`,
            })
            continue
        }
        const paths = walk(absolute).sort()
        if (paths.length === 0) {
            extraViolations.push({
                file: dir,
                line: 1,
                code: 'CONTRACT_DIRECTORY_EMPTY',
                message: `contract directory ${dir} contains no contract files`,
            })
            continue
        }
        for (const path of paths) {
            files.push({
                file: relative(root, path).split(sep).join('/'),
                content: readFileSync(path, 'utf8'),
            })
        }
    }

    const builderPath = join(root, BUILDER_FILE)
    const builderSource =
        existsSync(builderPath) && statSync(builderPath).isFile()
            ? readFileSync(builderPath, 'utf8')
            : undefined

    const repoSources: RepositorySource[] = []
    for (const expected of PAGINATED_REPOSITORIES) {
        const path = join(root, expected.file)
        if (!existsSync(path) || !statSync(path).isFile()) continue
        repoSources.push({
            file: expected.file,
            content: readFileSync(path, 'utf8'),
        })
    }

    return { files, builderSource, repoSources, extraViolations }
}

function main(): number {
    const { files, builderSource, repoSources, extraViolations } =
        readRepoInputs()
    const violations = evaluateQueryCost({
        files,
        builderSource,
        repoSources,
        extraViolations,
    })

    if (violations.length > 0) {
        console.error(
            `FAIL: query-cost guard — ${String(violations.length)} violation(s):\n`
        )
        for (const violation of violations) {
            console.error(
                `  ${violation.file}:${String(violation.line)} [${violation.code}] ${violation.message}`
            )
        }
        return 1
    }

    console.log(
        `PASS: query-cost guard — ${String(files.length)} contract file(s) bounded by max ${String(MAX_QUERY_PAGE_LIMIT)}; shared builder clamps; ${String(PAGINATED_REPOSITORIES.length)} repositories paginate.`
    )
    return 0
}

if (import.meta.main) process.exit(main())
