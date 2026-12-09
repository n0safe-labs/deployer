/**
 * A bounded TOML reader for `fly.toml`.
 *
 * It is deliberately not a complete TOML 1.0 implementation: the importer only
 * needs tables, arrays of tables, strings, numbers, booleans, arrays and inline
 * tables. Every construct it does not support is rejected with a line/column
 * issue instead of being guessed, so a Fly file can never be read partially and
 * silently lose a setting.
 *
 * Unsupported on purpose (all reported): multi-line strings, dates/times,
 * hexadecimal/octal/binary integers, `inf`/`nan`, and anything after a value on
 * the same line.
 */

export type TomlValue = string | number | boolean | TomlValue[] | TomlObject

export interface TomlObject {
    [key: string]: TomlValue
}

export type TomlTable = TomlObject

export type TomlIssue = {
    readonly line: number
    readonly column: number
    readonly message: string
}

export class TomlParseError extends Error {
    readonly issues: readonly TomlIssue[]

    constructor(issues: readonly TomlIssue[]) {
        super(
            issues.length === 1
                ? `cannot parse TOML: line ${String(issues[0]?.line ?? 1)}, column ${String(issues[0]?.column ?? 1)}: ${issues[0]?.message ?? 'invalid input'}`
                : `cannot parse TOML: ${String(issues.length)} problems (${issues
                      .map(
                          (issue) =>
                              `line ${String(issue.line)}, column ${String(issue.column)}: ${issue.message}`
                      )
                      .join('; ')})`
        )
        this.name = 'TomlParseError'
        this.issues = issues
    }
}

const BARE_KEY = /^[A-Za-z0-9_-]+$/
const NUMBER =
    /^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/
const HEX = /^0[xX]/
const OCTAL = /^0[oO]/
const BINARY = /^0[bB]/
const DATE = /^\d{4}-\d{2}-\d{2}/
const TIME = /^\d{2}:\d{2}:\d{2}/

class Scanner {
    index = 0
    line = 1
    column = 1

    constructor(readonly text: string) {}

    get eof(): boolean {
        return this.index >= this.text.length
    }

    peek(offset = 0): string | undefined {
        return this.text[this.index + offset]
    }

    advance(): string {
        const character = this.text[this.index]
        if (character === undefined) this.fail('unexpected end of input')
        this.index += 1
        if (character === '\n') {
            this.line += 1
            this.column = 1
        } else {
            this.column += 1
        }
        return character
    }

    fail(message: string, line = this.line, column = this.column): never {
        throw new TomlParseError([{ line, column, message }])
    }

    skipSpaces(): void {
        while (this.peek() === ' ' || this.peek() === '\t') this.advance()
    }

    skipComment(): void {
        if (this.peek() !== '#') return
        while (!this.eof && this.peek() !== '\n') this.advance()
    }

    /** Skip spaces, comments and (optionally) newlines between tokens. */
    skipIgnored(allowNewline: boolean): void {
        for (;;) {
            this.skipSpaces()
            if (this.peek() === '#') {
                this.skipComment()
                continue
            }
            if (this.peek() === '\r') {
                if (this.peek(1) !== '\n') {
                    this.fail('a carriage return must be followed by a newline')
                }
                if (!allowNewline) return
                this.advance()
                continue
            }
            if (this.peek() === '\n' && allowNewline) {
                this.advance()
                continue
            }
            return
        }
    }

    expect(character: string): void {
        if (this.peek() !== character) {
            this.fail(`expected "${character}"`)
        }
        this.advance()
    }

    /** Consume spaces/comments, then require the end of the line. */
    expectLineEnd(): void {
        this.skipSpaces()
        this.skipComment()
        if (this.eof) return
        if (this.peek() === '\r') {
            if (this.peek(1) !== '\n') {
                this.fail('a carriage return must be followed by a newline')
            }
            this.advance()
        }
        if (this.peek() !== '\n') {
            this.fail('unexpected characters after the value')
        }
        this.advance()
    }
}

function isTable(value: TomlValue | undefined): value is TomlTable {
    return typeof value === 'object' && !Array.isArray(value)
}

class Parser {
    readonly root: TomlTable = {}
    readonly explicitTables = new WeakSet<TomlTable>()
    current: TomlTable = this.root

    constructor(readonly scanner: Scanner) {}

    parse(): TomlTable {
        if (this.scanner.text.startsWith('\uFEFF')) this.scanner.index = 1
        for (;;) {
            this.scanner.skipIgnored(true)
            if (this.scanner.eof) break
            if (this.scanner.peek() === '[') {
                this.parseTableHeader()
            } else {
                this.parseAssignment()
            }
            this.scanner.expectLineEnd()
        }
        return this.root
    }

    private parseTableHeader(): void {
        const start = this.scanner
        const line = start.line
        const column = start.column
        start.advance()
        const array = start.peek() === '['
        if (array) start.advance()
        start.skipSpaces()
        const path = this.parseKeyPath()
        start.skipSpaces()
        start.expect(']')
        if (array) start.expect(']')
        if (path.length === 0) {
            start.fail('a table header needs a name', line, column)
        }

        if (array) {
            const parent = this.resolveParent(path, line, column)
            const last = path[path.length - 1] ?? ''
            const existing = parent[last]
            if (existing === undefined) {
                parent[last] = [{}]
            } else if (Array.isArray(existing)) {
                existing.push({})
            } else {
                start.fail(
                    `"${path.join('.')}" is already a value, not an array of tables`,
                    line,
                    column
                )
            }
            const entries = parent[last]
            const lastTable = Array.isArray(entries)
                ? entries[entries.length - 1]
                : undefined
            if (!isTable(lastTable)) {
                start.fail('internal array-of-tables state is invalid')
            }
            this.current = lastTable as TomlTable
            return
        }

        const parent = this.resolveParent(path, line, column)
        const last = path[path.length - 1] ?? ''
        const existing = parent[last]
        const key = path.join('.')
        if (existing === undefined) {
            const table: TomlTable = {}
            parent[last] = table
            this.current = table
        } else if (Array.isArray(existing)) {
            start.fail(
                `"${key}" is an array of tables; use [[${key}]] to open one`,
                line,
                column
            )
        } else if (!isTable(existing)) {
            start.fail(`"${key}" is already a value, not a table`, line, column)
        } else {
            this.current = existing
        }
        if (this.explicitTables.has(this.current)) {
            start.fail(`table "${key}" is defined twice`, line, column)
        }
        this.explicitTables.add(this.current)
    }

    private resolveParent(
        path: readonly string[],
        line: number,
        column: number
    ): TomlTable {
        let node: TomlValue = this.root
        for (const segment of path.slice(0, -1)) {
            if (Array.isArray(node)) {
                const last: TomlValue | undefined = node[node.length - 1]
                if (!isTable(last)) {
                    this.scanner.fail(
                        `"${segment}" is not inside a table`,
                        line,
                        column
                    )
                }
                node = last
            }
            if (!isTable(node)) {
                this.scanner.fail(`"${segment}" is not a table`, line, column)
            }
            const next: TomlValue | undefined = node[segment]
            if (next === undefined) {
                const table: TomlTable = {}
                node[segment] = table
                node = table
                continue
            }
            node = next
        }
        if (Array.isArray(node)) {
            const last: TomlValue | undefined = node[node.length - 1]
            if (!isTable(last)) {
                this.scanner.fail('the parent is not a table', line, column)
            }
            node = last
        }
        if (!isTable(node)) {
            this.scanner.fail('the parent is not a table', line, column)
        }
        return node
    }

    private parseAssignment(): void {
        const line = this.scanner.line
        const column = this.scanner.column
        const path = this.parseKeyPath()
        if (path.length === 0) {
            this.scanner.fail('expected a key', line, column)
        }
        this.scanner.skipSpaces()
        this.scanner.expect('=')
        this.scanner.skipSpaces()
        const value = this.parseValue()

        let table = this.current
        for (const segment of path.slice(0, -1)) {
            const next = table[segment]
            if (next === undefined) {
                const created: TomlTable = {}
                table[segment] = created
                table = created
                continue
            }
            if (!isTable(next)) {
                this.scanner.fail(
                    `"${path.join('.')}" conflicts with an existing value`,
                    line,
                    column
                )
            }
            table = next
        }
        const key = path[path.length - 1] ?? ''
        if (table[key] !== undefined) {
            this.scanner.fail(
                `"${path.join('.')}" is defined twice`,
                line,
                column
            )
        }
        table[key] = value
    }

    private parseKeyPath(): string[] {
        const path: string[] = []
        for (;;) {
            this.scanner.skipSpaces()
            path.push(this.parseKeySegment())
            this.scanner.skipSpaces()
            if (this.scanner.peek() !== '.') return path
            this.scanner.advance()
        }
    }

    private parseKeySegment(): string {
        const scanner = this.scanner
        if (scanner.peek() === '"') return this.parseBasicString()
        if (scanner.peek() === "'") return this.parseLiteralString()
        let text = ''
        while (!scanner.eof && BARE_KEY.test(scanner.peek() ?? '')) {
            text += scanner.advance()
        }
        if (text === '') {
            scanner.fail('expected a bare or quoted key')
        }
        return text
    }

    private parseValue(): TomlValue {
        const scanner = this.scanner
        const character = scanner.peek()
        if (character === '"') return this.parseBasicString()
        if (character === "'") return this.parseLiteralString()
        if (character === '[') return this.parseArray()
        if (character === '{') return this.parseInlineTable()
        if (character === 't' || character === 'f') {
            return this.parseBoolean()
        }
        if (character === 'i' || character === 'n') {
            return this.parseNumber()
        }
        if (
            character === '+' ||
            character === '-' ||
            (character !== undefined && /\d/.test(character))
        ) {
            return this.parseNumber()
        }
        return scanner.fail('expected a TOML value')
    }

    private parseBoolean(): boolean {
        const scanner = this.scanner
        for (const [text, value] of [
            ['true', true],
            ['false', false],
        ] as const) {
            if (scanner.text.startsWith(text, scanner.index)) {
                for (const _character of text) {
                    scanner.advance()
                }
                const after = scanner.peek()
                if (after !== undefined && /[A-Za-z0-9_-]/.test(after)) {
                    scanner.fail('invalid boolean')
                }
                return value
            }
        }
        return scanner.fail('invalid boolean')
    }

    private parseNumber(): number {
        const scanner = this.scanner
        const line = scanner.line
        const column = scanner.column
        let text = ''
        while (!scanner.eof && /[A-Za-z0-9_+.:-]/.test(scanner.peek() ?? '')) {
            text += scanner.advance()
        }
        if (HEX.test(text) || OCTAL.test(text) || BINARY.test(text)) {
            scanner.fail(
                'hexadecimal, octal and binary integers are not supported',
                line,
                column
            )
        }
        if (DATE.test(text) || TIME.test(text)) {
            scanner.fail('dates and times are not supported', line, column)
        }
        if (/^(?:[+-]?inf|nan|[+-]?nan)$/i.test(text)) {
            scanner.fail('inf and nan are not supported', line, column)
        }
        if (!NUMBER.test(text)) {
            scanner.fail(`"${text}" is not a supported number`, line, column)
        }
        const value = Number(text.replace(/_/g, ''))
        if (!Number.isFinite(value)) {
            scanner.fail(`"${text}" is not a finite number`, line, column)
        }
        return value
    }

    private parseBasicString(): string {
        const scanner = this.scanner
        const line = scanner.line
        const column = scanner.column
        scanner.expect('"')
        if (scanner.peek() === '"' && scanner.peek(1) === '"') {
            scanner.fail(
                'multi-line basic strings are not supported',
                line,
                column
            )
        }
        let text = ''
        for (;;) {
            if (scanner.eof) {
                scanner.fail('unterminated basic string', line, column)
            }
            const character = scanner.advance()
            if (character === '"') return text
            if (character === '\n' || character === '\r') {
                scanner.fail('basic strings cannot span lines', line, column)
            }
            if (character !== '\\') {
                text += character
                continue
            }
            const escape = scanner.advance()
            switch (escape) {
                case 'b':
                    text += '\b'
                    break
                case 't':
                    text += '\t'
                    break
                case 'n':
                    text += '\n'
                    break
                case 'f':
                    text += '\f'
                    break
                case 'r':
                    text += '\r'
                    break
                case '"':
                    text += '"'
                    break
                case '\\':
                    text += '\\'
                    break
                case 'u':
                    text += this.parseUnicodeEscape(4, line, column)
                    break
                case 'U':
                    text += this.parseUnicodeEscape(8, line, column)
                    break
                default:
                    scanner.fail(
                        `unsupported escape "\\${escape}"`,
                        line,
                        column
                    )
            }
        }
    }

    private parseUnicodeEscape(
        digits: number,
        line: number,
        column: number
    ): string {
        const scanner = this.scanner
        let hex = ''
        for (let index = 0; index < digits; index += 1) {
            const character = scanner.advance()
            if (!/[0-9A-Fa-f]/.test(character)) {
                scanner.fail('invalid unicode escape', line, column)
            }
            hex += character
        }
        const code = Number.parseInt(hex, 16)
        if (!Number.isFinite(code) || code > 0x10ffff) {
            scanner.fail('invalid unicode code point', line, column)
        }
        try {
            return String.fromCodePoint(code)
        } catch {
            return scanner.fail('invalid unicode code point', line, column)
        }
    }

    private parseLiteralString(): string {
        const scanner = this.scanner
        const line = scanner.line
        const column = scanner.column
        scanner.expect("'")
        if (scanner.peek() === "'" && scanner.peek(1) === "'") {
            scanner.fail(
                'multi-line literal strings are not supported',
                line,
                column
            )
        }
        let text = ''
        for (;;) {
            if (scanner.eof) {
                scanner.fail('unterminated literal string', line, column)
            }
            const character = scanner.advance()
            if (character === "'") return text
            if (character === '\n' || character === '\r') {
                scanner.fail('literal strings cannot span lines', line, column)
            }
            text += character
        }
    }

    private parseArray(): TomlValue[] {
        const scanner = this.scanner
        const line = scanner.line
        const column = scanner.column
        scanner.expect('[')
        const values: TomlValue[] = []
        for (;;) {
            scanner.skipIgnored(true)
            if (scanner.eof) {
                scanner.fail('unterminated array', line, column)
            }
            if (scanner.peek() === ']') {
                scanner.advance()
                return values
            }
            values.push(this.parseValue())
            scanner.skipIgnored(true)
            if (scanner.peek() === ',') {
                scanner.advance()
                continue
            }
            if (scanner.peek() === ']') {
                scanner.advance()
                return values
            }
            scanner.fail('expected "," or "]" in an array')
        }
    }

    private parseInlineTable(): TomlTable {
        const scanner = this.scanner
        const line = scanner.line
        const column = scanner.column
        scanner.expect('{')
        const table: TomlTable = {}
        scanner.skipSpaces()
        if (scanner.peek() === '}') {
            scanner.advance()
            return table
        }
        for (;;) {
            scanner.skipSpaces()
            if (scanner.peek() === '\n' || scanner.peek() === '\r') {
                scanner.fail('inline tables cannot span lines', line, column)
            }
            const path = this.parseKeyPath()
            if (path.length === 0) {
                scanner.fail('expected a key in an inline table')
            }
            scanner.skipSpaces()
            scanner.expect('=')
            scanner.skipSpaces()
            const value = this.parseValue()
            let target = table
            for (const segment of path.slice(0, -1)) {
                const next = target[segment]
                if (next === undefined) {
                    const created: TomlTable = {}
                    target[segment] = created
                    target = created
                    continue
                }
                if (!isTable(next)) {
                    scanner.fail(
                        `"${path.join('.')}" conflicts with an existing value`
                    )
                }
                target = next as TomlTable
            }
            const key = path[path.length - 1] ?? ''
            if (target[key] !== undefined) {
                scanner.fail(`"${path.join('.')}" is defined twice`)
            }
            target[key] = value
            scanner.skipSpaces()
            if (scanner.peek() === ',') {
                scanner.advance()
                continue
            }
            if (scanner.peek() === '}') {
                scanner.advance()
                if (scanner.line !== line) {
                    scanner.fail(
                        'inline tables cannot span lines',
                        line,
                        column
                    )
                }
                return table
            }
            scanner.fail('expected "," or "}" in an inline table')
        }
    }
}

/** Parse a bounded TOML document into plain objects. Throws {@link TomlParseError}. */
export function parseToml(text: string): TomlTable {
    return new Parser(new Scanner(text)).parse()
}
