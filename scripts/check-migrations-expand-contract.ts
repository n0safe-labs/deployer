#!/usr/bin/env bun
/**
 * Fail on destructive global migrations that break the expand/contract window.
 *
 * ── RULES ──────────────────────────────────────────────────────────────────
 * Additive/expand SQL always passes: CREATE TABLE/INDEX, nullable ADD COLUMN
 * or ADD COLUMN with DEFAULT, constraints, backfills.
 *
 * - `EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW`: DROP TABLE, DROP COLUMN,
 *   RENAME, ALTER COLUMN ... TYPE or DROP CONSTRAINT requires BOTH a
 *   `-- expand-contract: contract` marker in the migration AND an earlier
 *   migration (lower folder timestamp/name in the scan set) touching the same
 *   table — the prior expand window.
 * - `EXPAND_REQUIRES_BACKFILL`: `ALTER TABLE ... ADD COLUMN ... NOT NULL`
 *   without DEFAULT requires a `-- backfill:` marker in the migration.
 *
 * SQL parsing strips line/block comments, preserves quoted identifiers and
 * ignores keywords inside string literals. `--> statement-breakpoint` and
 * semicolons delimit statements.
 *
 * Usage:
 *   bun --bun scripts/check-migrations-expand-contract.ts --base <ref>
 *   bun --bun scripts/check-migrations-expand-contract.ts --files <path...>
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const GLOBAL_MIGRATIONS = 'packages/schema/migrations/global'

export type ExpandContractViolationCode =
    'EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW' | 'EXPAND_REQUIRES_BACKFILL'

export interface MigrationSqlInput {
    /** Repo-relative migration path, e.g. packages/schema/migrations/global/.../migration.sql */
    readonly path: string
    readonly sql: string
}

export interface ExpandContractViolation {
    readonly path: string
    readonly code: ExpandContractViolationCode
    readonly line: number
    readonly statement: string
    readonly message: string
}

type SqlStatement = { readonly text: string; readonly line: number }

type ParsedMigration = {
    readonly statements: readonly SqlStatement[]
    readonly hasContractMarker: boolean
    readonly hasBackfillMarker: boolean
}

const IDENT = '(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)'
const QUALIFIED = `${IDENT}(?:\\s*\\.\\s*${IDENT})?`

function countNewlines(value: string): number {
    let count = 0
    for (const char of value) if (char === '\n') count += 1
    return count
}

/** Strip comments, isolate literals and split statements at breakpoints/semicolons. */
function parseMigrationSql(sql: string): ParsedMigration {
    const statements: SqlStatement[] = []
    let cleaned = ''
    let statementHasContent = false
    let statementLine = 1
    let line = 1
    let hasContractMarker = false
    let hasBackfillMarker = false
    let index = 0

    const append = (value: string): void => {
        if (!statementHasContent && value.trim().length > 0) {
            statementHasContent = true
            statementLine = line
        }
        cleaned += value
    }

    const pushStatement = (): void => {
        const text = cleaned.trim()
        if (text.length > 0) statements.push({ text, line: statementLine })
        cleaned = ''
        statementHasContent = false
    }

    while (index < sql.length) {
        const char = sql[index]
        const next = sql[index + 1]

        if (char === '-' && next === '-') {
            let cursor = index + 2
            let body = ''
            while (
                cursor < sql.length &&
                sql[cursor] !== '\n' &&
                sql[cursor] !== '\r'
            ) {
                body += sql[cursor]
                cursor += 1
            }
            if (/^\s*expand-contract:\s*contract\b/i.test(body)) {
                hasContractMarker = true
            }
            if (/^\s*backfill:/i.test(body)) hasBackfillMarker = true
            if (/^>\s*statement-breakpoint\b/i.test(body)) {
                pushStatement()
            } else {
                append(' ')
            }
            index = cursor
            continue
        }

        if (char === '/' && next === '*') {
            const end = sql.indexOf('*/', index + 2)
            const stop = end === -1 ? sql.length : end + 2
            const chunk = sql.slice(index, stop)
            line += countNewlines(chunk)
            append(' ')
            index = stop
            continue
        }

        if (char === "'") {
            let cursor = index + 1
            let chunk = "'"
            while (cursor < sql.length) {
                const current = sql[cursor]
                chunk += current
                if (current === "'") {
                    if (sql[cursor + 1] === "'") {
                        chunk += "'"
                        cursor += 2
                        continue
                    }
                    cursor += 1
                    break
                }
                cursor += 1
            }
            line += countNewlines(chunk)
            append("'<str>'")
            index = cursor
            continue
        }

        if (char === '"') {
            let cursor = index + 1
            let chunk = '"'
            while (cursor < sql.length) {
                const current = sql[cursor]
                chunk += current
                if (current === '"') {
                    if (sql[cursor + 1] === '"') {
                        chunk += '"'
                        cursor += 2
                        continue
                    }
                    cursor += 1
                    break
                }
                cursor += 1
            }
            line += countNewlines(chunk)
            append(chunk)
            index = cursor
            continue
        }

        if (char === '$') {
            const tagMatch = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(
                sql.slice(index)
            )
            if (tagMatch !== null) {
                const tag = tagMatch[0]
                const close = sql.indexOf(tag, index + tag.length)
                if (close !== -1) {
                    const chunk = sql.slice(index, close + tag.length)
                    line += countNewlines(chunk)
                    append("'<str>'")
                    index = close + tag.length
                    continue
                }
            }
        }

        if (char === ';') {
            pushStatement()
            index += 1
            continue
        }

        if (char === '\n') line += 1
        append(char ?? '')
        index += 1
    }

    pushStatement()
    return { statements, hasContractMarker, hasBackfillMarker }
}

function normalizeIdentifier(raw: string): string {
    return raw.replace(/"/g, '').replace(/\s+/g, '').toLowerCase()
}

function cleanStatement(statement: string): string {
    return statement.replace(/\s+/g, ' ').trim()
}

function extractTableRefs(sql: string): string[] {
    const refs: string[] = []
    const add = (raw: string | undefined): void => {
        if (raw === undefined) return
        const normalized = normalizeIdentifier(raw)
        if (normalized.length > 0 && !refs.includes(normalized)) {
            refs.push(normalized)
        }
    }

    const addCreateTable = new RegExp(
        `^\\s*CREATE\\s+(?:UNLOGGED\\s+|TEMP(?:ORARY)?\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUALIFIED})`,
        'i'
    ).exec(sql)
    if (addCreateTable !== null) add(addCreateTable[1])

    const addAlterTable = new RegExp(
        `^\\s*ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${QUALIFIED})`,
        'i'
    ).exec(sql)
    if (addAlterTable !== null) add(addAlterTable[1])

    const dropTable = /^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+?)\s*$/i.exec(
        sql
    )
    if (dropTable !== null) {
        const withoutCascade = (dropTable[1] ?? '').replace(
            /\s+(?:CASCADE|RESTRICT)\s*$/i,
            ''
        )
        const identifiers = new RegExp(QUALIFIED, 'gi')
        let match: RegExpExecArray | null
        while ((match = identifiers.exec(withoutCascade)) !== null) {
            add(match[0])
        }
    }

    const createIndex = new RegExp(
        `^\\s*CREATE\\s+(?:UNIQUE\\s+)?INDEX\\b[\\s\\S]*?\\bON\\s+(${QUALIFIED})`,
        'i'
    ).exec(sql)
    if (createIndex !== null) add(createIndex[1])

    const insertInto = new RegExp(
        `^\\s*INSERT\\s+INTO\\s+(${QUALIFIED})`,
        'i'
    ).exec(sql)
    if (insertInto !== null) add(insertInto[1])

    const update = new RegExp(
        `^\\s*UPDATE\\s+(${QUALIFIED})\\s+SET\\b`,
        'i'
    ).exec(sql)
    if (update !== null) add(update[1])

    const deleteFrom = new RegExp(
        `^\\s*DELETE\\s+FROM\\s+(${QUALIFIED})`,
        'i'
    ).exec(sql)
    if (deleteFrom !== null) add(deleteFrom[1])

    const truncate = new RegExp(
        `^\\s*TRUNCATE\\s+(?:TABLE\\s+)?(${QUALIFIED})`,
        'i'
    ).exec(sql)
    if (truncate !== null) add(truncate[1])

    return refs
}

function destructiveKind(
    sql: string
): { kind: string; tables: string[] } | null {
    const trimmed = sql.trim()
    if (/^DROP\s+TABLE\b/i.test(trimmed)) {
        return { kind: 'DROP TABLE', tables: extractTableRefs(trimmed) }
    }
    if (!/^ALTER\s+TABLE\b/i.test(trimmed)) return null
    const tables = extractTableRefs(trimmed)
    if (/\bDROP\s+CONSTRAINT\b/i.test(trimmed)) {
        return { kind: 'DROP CONSTRAINT', tables }
    }
    const dropColumn = new RegExp(
        `\\bDROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?(?!CONSTRAINT\\b|DEFAULT\\b|NOT\\b|EXPRESSION\\b|IDENTITY\\b)${IDENT}`,
        'i'
    )
    if (dropColumn.test(trimmed)) {
        return { kind: 'DROP COLUMN', tables }
    }
    if (/\bRENAME\b/i.test(trimmed)) {
        return { kind: 'RENAME', tables }
    }
    const alterType = new RegExp(
        `\\bALTER\\s+(?:COLUMN\\s+)?${IDENT}\\s+(?:SET\\s+DATA\\s+)?TYPE\\b`,
        'i'
    )
    if (alterType.test(trimmed)) {
        return { kind: 'ALTER COLUMN TYPE', tables }
    }
    return null
}

function splitTopLevelActions(value: string): string[] {
    const actions: string[] = []
    let depth = 0
    let inQuotes = false
    let start = 0
    for (let index = 0; index < value.length; index += 1) {
        const char = value[index]
        if (char === '"') {
            if (inQuotes && value[index + 1] === '"') {
                index += 1
                continue
            }
            inQuotes = !inQuotes
            continue
        }
        if (inQuotes) continue
        if (char === '(') depth += 1
        else if (char === ')') depth = Math.max(0, depth - 1)
        else if (char === ',' && depth === 0) {
            actions.push(value.slice(start, index))
            start = index + 1
        }
    }
    actions.push(value.slice(start))
    return actions
}

function tableAndActions(
    sql: string
): { table: string; actions: string } | null {
    const match = new RegExp(
        `^\\s*ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${QUALIFIED})\\s+([\\s\\S]*)$`,
        'i'
    ).exec(sql)
    if (match === null) return null
    return {
        table: normalizeIdentifier(match[1] ?? ''),
        actions: match[2] ?? '',
    }
}

function findDestructiveStatements(
    statements: readonly SqlStatement[]
): Array<{ kind: string; tables: string[]; statement: SqlStatement }> {
    const result: Array<{
        kind: string
        tables: string[]
        statement: SqlStatement
    }> = []
    for (const statement of statements) {
        const found = destructiveKind(statement.text)
        if (found !== null) {
            result.push({
                kind: found.kind,
                tables: found.tables,
                statement,
            })
        }
    }
    return result
}

function findBackfillViolations(
    statements: readonly SqlStatement[]
): SqlStatement[] {
    const result: SqlStatement[] = []
    const addColumn =
        /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?!CONSTRAINT\b|PRIMARY\b|UNIQUE\b|FOREIGN\b|CHECK\b|EXCLUDE\b|DEFAULT\b)([\s\S]*)$/i
    for (const statement of statements) {
        const parsed = tableAndActions(statement.text)
        if (parsed === null) continue
        for (const action of splitTopLevelActions(parsed.actions)) {
            const trimmed = action.trim()
            const match = addColumn.exec(trimmed)
            if (match === null) continue
            const definition = match[1] ?? ''
            if (/\bNOT\s+NULL\b/i.test(definition)) {
                if (!/\bDEFAULT\b/i.test(definition)) {
                    result.push(statement)
                }
            }
        }
    }
    return result
}

function migrationSortKey(path: string): { timestamp: number; name: string } {
    const normalized = path.replaceAll('\\', '/')
    const match = /(?:^|\/)(\d{14})_([^/]+)\//.exec(normalized)
    if (match !== null) {
        return {
            timestamp: Number(match[1]),
            name: `${match[1]}_${match[2]}`,
        }
    }
    const fallback = /(\d{14})_/.exec(normalized)
    return {
        timestamp: fallback === null ? 0 : Number(fallback[1]),
        name: normalized,
    }
}

function compareMigrationPaths(a: string, b: string): number {
    const left = migrationSortKey(a)
    const right = migrationSortKey(b)
    if (left.timestamp !== right.timestamp) {
        return left.timestamp < right.timestamp ? -1 : 1
    }
    if (left.name === right.name) return a < b ? -1 : a > b ? 1 : 0
    return left.name < right.name ? -1 : 1
}

/**
 * Pure scan over migration SQL inputs. Inputs may be any subset — "earlier"
 * means lower migration timestamp/name within the provided scan set.
 */
export function findExpandContractViolations(
    inputs: readonly MigrationSqlInput[]
): ExpandContractViolation[] {
    const violations: ExpandContractViolation[] = []
    const entries = inputs
        .map((input) => {
            const parsed = parseMigrationSql(input.sql)
            const touched = new Set<string>()
            for (const statement of parsed.statements) {
                for (const table of extractTableRefs(statement.text)) {
                    touched.add(table)
                }
            }
            return {
                path: input.path,
                parsed,
                touched,
                destructive: findDestructiveStatements(parsed.statements),
                backfillViolations: findBackfillViolations(parsed.statements),
            }
        })
        .sort((a, b) => compareMigrationPaths(a.path, b.path))

    for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index]
        if (entry === undefined) continue
        const earlier = entries.slice(0, index)

        for (const destructive of entry.destructive) {
            const statementText = cleanStatement(destructive.statement.text)
            if (!entry.parsed.hasContractMarker) {
                violations.push({
                    path: entry.path,
                    code: 'EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW',
                    line: destructive.statement.line,
                    statement: statementText,
                    message: `${destructive.kind} is destructive and requires a prior expand migration plus the '-- expand-contract: contract' marker.`,
                })
                continue
            }
            const hasPriorWindow =
                destructive.tables.length > 0 &&
                destructive.tables.every((table) =>
                    earlier.some((candidate) => candidate.touched.has(table))
                )
            if (!hasPriorWindow) {
                violations.push({
                    path: entry.path,
                    code: 'EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW',
                    line: destructive.statement.line,
                    statement: statementText,
                    message: `${destructive.kind} on [${destructive.tables.join(', ')}] has no earlier migration in the scan set touching the same table; the expand window is missing.`,
                })
            }
        }

        if (!entry.parsed.hasBackfillMarker) {
            for (const statement of entry.backfillViolations) {
                violations.push({
                    path: entry.path,
                    code: 'EXPAND_REQUIRES_BACKFILL',
                    line: statement.line,
                    statement: cleanStatement(statement.text),
                    message:
                        "ADD COLUMN ... NOT NULL without DEFAULT requires a backfill plan; add DEFAULT or the '-- backfill:' marker.",
                })
            }
        }
    }

    return violations
}

function walkMigrationFiles(directory: string): string[] {
    if (!existsSync(directory)) return []
    const files: string[] = []
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name)
        if (entry.isDirectory()) {
            files.push(...walkMigrationFiles(full))
        } else if (entry.isFile() && entry.name === 'migration.sql') {
            files.push(relative(ROOT, full).replaceAll('\\', '/'))
        }
    }
    return files
}

function normalizeRepoPath(path: string): string {
    const absolute = isAbsolute(path) ? path : resolve(ROOT, path)
    return relative(ROOT, absolute).replaceAll('\\', '/')
}

function parseArgs(argv: readonly string[]):
    | { readonly help: true }
    | {
          readonly help: false
          readonly base?: string
          readonly files: string[]
      } {
    const files: string[] = []
    let base: string | undefined
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]
        if (argument === '--help' || argument === '-h') {
            return { help: true }
        }
        if (argument === '--base') {
            const value = argv[index + 1]
            if (value === undefined) throw new Error('--base needs a value')
            base = value
            index += 1
            continue
        }
        if (argument?.startsWith('--base=')) {
            base = argument.slice('--base='.length)
            continue
        }
        if (argument === '--files') {
            let cursor = index + 1
            while (
                cursor < argv.length &&
                !(argv[cursor] ?? '').startsWith('--')
            ) {
                for (const path of (argv[cursor] ?? '').split(',')) {
                    if (path.trim().length > 0) files.push(path.trim())
                }
                cursor += 1
            }
            index = cursor - 1
            continue
        }
        if (argument?.startsWith('--files=')) {
            for (const path of argument.slice('--files='.length).split(',')) {
                if (path.trim().length > 0) files.push(path.trim())
            }
            continue
        }
        throw new Error(`Unknown argument '${argument ?? ''}' (try --help)`)
    }
    return {
        help: false,
        ...(base === undefined ? {} : { base }),
        files,
    }
}

const USAGE = `Usage: bun --bun scripts/check-migrations-expand-contract.ts --base <ref>
       bun --bun scripts/check-migrations-expand-contract.ts --files <path...>

Checks global migration SQL for destructive operations without an earlier
expand window and ADD COLUMN NOT NULL without DEFAULT/backfill marker.`

function main(argv: readonly string[]): number {
    let parsed
    try {
        parsed = parseArgs(argv)
    } catch (error) {
        console.error(
            `error: ${error instanceof Error ? error.message : String(error)}`
        )
        console.error(USAGE)
        return 1
    }
    if (parsed.help) {
        console.log(USAGE)
        return 0
    }
    if (parsed.base === undefined && parsed.files.length === 0) {
        console.error(USAGE)
        return 1
    }

    let targetPaths: string[]
    if (parsed.base !== undefined) {
        const diff = spawnSync(
            'git',
            [
                'diff',
                '--name-only',
                '--diff-filter=AM',
                `${parsed.base}...HEAD`,
                '--',
                GLOBAL_MIGRATIONS,
            ],
            { cwd: ROOT, encoding: 'utf8' }
        )
        if (diff.status !== 0) {
            console.error(
                `error: git diff failed: ${(diff.stderr ?? '').trim()}`
            )
            return 1
        }
        targetPaths = (diff.stdout ?? '')
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.endsWith('.sql'))
            .map(normalizeRepoPath)
    } else {
        targetPaths = parsed.files.map(normalizeRepoPath)
    }

    const targets = new Set(targetPaths)
    const allPaths = new Set([
        ...walkMigrationFiles(join(ROOT, GLOBAL_MIGRATIONS)),
        ...targetPaths,
    ])
    const inputs: MigrationSqlInput[] = []
    for (const path of allPaths) {
        const absolute = resolve(ROOT, path)
        if (!existsSync(absolute)) continue
        inputs.push({ path, sql: readFileSync(absolute, 'utf8') })
    }

    const violations = findExpandContractViolations(inputs).filter(
        (violation) => targets.has(violation.path)
    )
    if (violations.length === 0) {
        console.log(
            `PASS: checked ${String(targetPaths.length)} changed global migration file(s); no expand/contract violations.`
        )
        return 0
    }
    for (const violation of violations) {
        console.error(
            `${violation.path}:${String(violation.line)} ${violation.code} ${violation.message}`
        )
        console.error(`  ${violation.statement}`)
    }
    return 1
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
