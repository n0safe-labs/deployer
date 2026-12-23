#!/usr/bin/env bun
/**
 * README quickstart guard.
 *
 * Every `bun run <script>` in a README fenced code block must exist in the root
 * package.json `scripts`. Every row of a README env table (header first cell
 * matching /variable|name/i) must use a backticked uppercase key that exists in
 * `.env.example` (active or commented), appear once, have a non-empty purpose,
 * and the core quickstart keys must all be documented.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CORE_ENV_KEYS = [
    'NEXT_PUBLIC_API_URL',
    'API_PORT',
    'NEXT_PUBLIC_APP_URL',
    'NEXT_PUBLIC_APP_PORT',
    'AUTH_BASE_DOMAIN',
    'NODE_ENV',
] as const

export const PASS_MESSAGE =
    'PASS: README quickstart commands and env table match .env.example and package.json.'

export interface EnvTableRow {
    readonly key: string
    readonly purpose: string
}

export interface ParsedEnvTables {
    readonly rows: EnvTableRow[]
    readonly issues: string[]
    readonly tableCount: number
}

export interface ReadmeEnvInput {
    readonly readme: string
    readonly packageJson: unknown
    readonly envExample: string
}

export interface ReadmeEnvEvaluation {
    readonly ok: boolean
    readonly violations: string[]
}

export function extractFencedCodeBlocks(markdown: string): string[] {
    const blocks: string[] = []
    let fence: { readonly char: string; readonly length: number } | null = null
    let current: string[] = []
    for (const line of markdown.split(/\r?\n/)) {
        const match = /^\s*(`{3,}|~{3,})/.exec(line)
        if (match !== null) {
            const marker = match[1] ?? ''
            if (fence === null) {
                fence = { char: marker[0] ?? '', length: marker.length }
                current = []
            } else if (
                marker[0] === fence.char &&
                marker.length >= fence.length &&
                line
                    .trim()
                    .replace(/^[`~]+/, '')
                    .trim().length === 0
            ) {
                blocks.push(current.join('\n'))
                fence = null
                current = []
            }
            continue
        }
        if (fence !== null) current.push(line)
    }
    return blocks
}

function stripShellComment(line: string): string {
    let quote: '"' | "'" | null = null
    for (let index = 0; index < line.length; index += 1) {
        const char = line[index]
        if (quote !== null) {
            if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'") {
            quote = char
            continue
        }
        if (char === '#' && (index === 0 || /\s/.test(line[index - 1] ?? ''))) {
            return line.slice(0, index)
        }
    }
    return line
}

export function extractBunRunScripts(markdown: string): string[] {
    const scripts: string[] = []
    const commandPattern =
        /\bbun(?:\s+--bun)?\s+run\s+([A-Za-z0-9@][A-Za-z0-9:_.@/-]*)/g
    for (const block of extractFencedCodeBlocks(markdown)) {
        for (const rawLine of block.split(/\r?\n/)) {
            const line = stripShellComment(rawLine)
            commandPattern.lastIndex = 0
            let match: RegExpExecArray | null
            while ((match = commandPattern.exec(line)) !== null) {
                const script = match[1]
                if (script !== undefined) scripts.push(script)
            }
        }
    }
    return scripts
}

export function parseEnvExampleKeys(content: string): Set<string> {
    const keys = new Set<string>()
    for (const line of content.split(/\r?\n/)) {
        const match = /^\s*(?:#\s*)?([A-Z_][A-Z0-9_]*)\s*=/.exec(line)
        if (match !== null && match[1] !== undefined) keys.add(match[1])
    }
    return keys
}

function splitTableRow(line: string): string[] {
    let trimmed = line.trim()
    if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
    if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
    return trimmed.split('|').map((cell) => cell.trim())
}

function isSeparatorRow(line: string): boolean {
    if (!line.includes('|')) return false
    const cells = splitTableRow(line)
    return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

export function parseEnvTables(markdown: string): ParsedEnvTables {
    const lines = markdown.split(/\r?\n/)
    const rows: EnvTableRow[] = []
    const issues: string[] = []
    let tableCount = 0
    let index = 0
    while (index < lines.length) {
        const headerLine = lines[index] ?? ''
        const separatorLine = lines[index + 1] ?? ''
        if (headerLine.includes('|') && isSeparatorRow(separatorLine)) {
            const headerCells = splitTableRow(headerLine)
            const isEnvTable = /variable|name/i.test(headerCells[0] ?? '')
            let bodyIndex = index + 2
            const bodyLines: string[] = []
            while (bodyIndex < lines.length) {
                const candidate = lines[bodyIndex] ?? ''
                if (candidate.trim() === '' || !candidate.includes('|')) break
                bodyLines.push(candidate)
                bodyIndex += 1
            }
            if (isEnvTable) {
                tableCount += 1
                for (
                    let rowIndex = 0;
                    rowIndex < bodyLines.length;
                    rowIndex += 1
                ) {
                    const rowLine = bodyLines[rowIndex] ?? ''
                    const cells = splitTableRow(rowLine)
                    const first = cells[0] ?? ''
                    const match = /^`([A-Z][A-Z0-9_]*)`$/.exec(first)
                    if (match === null || match[1] === undefined) {
                        issues.push(
                            `README env table row ${index + 3 + rowIndex} must start with a backticked uppercase env var: ${rowLine.trim()}`
                        )
                        continue
                    }
                    rows.push({
                        key: match[1],
                        purpose: (cells[1] ?? '').trim(),
                    })
                }
            }
            index = bodyIndex
            continue
        }
        index += 1
    }
    return { rows, issues, tableCount }
}

export function evaluateReadmeEnv(input: ReadmeEnvInput): ReadmeEnvEvaluation {
    const violations: string[] = []
    const { readme, packageJson, envExample } = input
    const readmeText = typeof readme === 'string' ? readme : ''
    const envExampleText = typeof envExample === 'string' ? envExample : ''

    if (readmeText.trim().length === 0) {
        violations.push('README.md is missing or empty')
    }
    if (envExampleText.trim().length === 0) {
        violations.push('.env.example is missing or empty')
    }

    let scripts: Record<string, unknown> = {}
    if (
        typeof packageJson !== 'object' ||
        packageJson === null ||
        Array.isArray(packageJson)
    ) {
        violations.push('package.json is not a JSON object')
    } else {
        const candidate = (packageJson as { scripts?: unknown }).scripts
        if (
            typeof candidate !== 'object' ||
            candidate === null ||
            Array.isArray(candidate)
        ) {
            violations.push('package.json has no scripts object')
        } else {
            scripts = candidate as Record<string, unknown>
        }
    }

    for (const script of extractBunRunScripts(readmeText)) {
        if (!Object.prototype.hasOwnProperty.call(scripts, script)) {
            violations.push(
                `README command "bun run ${script}" is not defined in package.json scripts`
            )
        }
    }

    const envKeys = parseEnvExampleKeys(envExampleText)
    if (envExampleText.trim().length > 0 && envKeys.size === 0) {
        violations.push('.env.example contains no environment variables')
    }

    const parsed = parseEnvTables(readmeText)
    violations.push(...parsed.issues)
    if (parsed.tableCount === 0) {
        violations.push('README has no environment variable table')
    } else if (parsed.rows.length === 0) {
        violations.push('README environment variable table has no rows')
    }

    const seen = new Set<string>()
    const documented = new Set<string>()
    for (const row of parsed.rows) {
        if (seen.has(row.key)) {
            violations.push(
                `Environment variable ${row.key} appears more than once in the README env table`
            )
        }
        seen.add(row.key)
        documented.add(row.key)
        if (row.purpose.trim().length === 0) {
            violations.push(
                `Environment variable ${row.key} has an empty purpose in the README env table`
            )
        }
        if (!envKeys.has(row.key)) {
            violations.push(
                `Environment variable ${row.key} is not present in .env.example`
            )
        }
    }
    for (const key of CORE_ENV_KEYS) {
        if (!documented.has(key)) {
            violations.push(
                `Core environment variable ${key} is missing from the README env table`
            )
        }
    }
    return { ok: violations.length === 0, violations }
}

export function main(): number {
    const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
    let readme: string
    let packageJsonRaw: string
    let envExample: string
    try {
        readme = readFileSync(resolve(root, 'README.md'), 'utf8')
        packageJsonRaw = readFileSync(resolve(root, 'package.json'), 'utf8')
        envExample = readFileSync(resolve(root, '.env.example'), 'utf8')
    } catch (error) {
        console.error(
            `FAIL: could not read README.md, package.json or .env.example: ${error instanceof Error ? error.message : String(error)}`
        )
        return 1
    }

    let packageJson: unknown
    try {
        packageJson = JSON.parse(packageJsonRaw) as unknown
    } catch (error) {
        console.error(
            `FAIL: package.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
        )
        return 1
    }

    const result = evaluateReadmeEnv({ readme, packageJson, envExample })
    if (result.ok) {
        console.log(PASS_MESSAGE)
        return 0
    }
    for (const violation of result.violations) console.error(violation)
    return 1
}

if (import.meta.main) process.exit(main())
