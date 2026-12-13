/**
 * A deliberately small YAML reader, enough for docker-compose files and the platform's own
 * manifests: block maps, block lists, quoted and plain scalars, `|` and `>` text blocks,
 * flow lists `[a, b]` and flow maps `{a: 1}`, and comments.
 *
 * What it does NOT read (anchors and aliases, merge keys, multi-document files, tags, complex
 * keys) it reports as an error with the line number instead of guessing, so an import never
 * silently drops half of a file. A real YAML library can replace this behind the same function.
 */

import { textValue } from '@/lib/format/text-humanize/text'

export type YamlValue =
    | string
    | number
    | boolean
    | null
    | YamlValue[]
    | { [key: string]: YamlValue }

export type YamlResult =
    { ok: true; value: YamlValue } | { ok: false; error: string; line: number }

interface Line {
    indent: number
    text: string
    /** 1-based line in the source, for messages. */
    no: number
}

class YamlError extends Error {
    constructor(
        message: string,
        readonly line: number
    ) {
        super(message)
    }
}

export function parseYaml(source: string): YamlResult {
    try {
        const lines = toLines(source)
        if (lines.length === 0) return { ok: true, value: null }
        const state = { lines, index: 0 }
        const first = lines[0]
        if (first === undefined) return { ok: true, value: null }
        const value = parseBlock(state, first.indent)
        if (state.index < lines.length) {
            const rest = lines[state.index]
            if (rest !== undefined)
                throw new YamlError(
                    'This line is indented differently from the lines above it.',
                    rest.no
                )
        }
        return { ok: true, value }
    } catch (error) {
        if (error instanceof YamlError)
            return { ok: false, error: error.message, line: error.line }
        throw error
    }
}

function stripComment(text: string): string {
    let quote: string | null = null
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index]
        if (quote !== null) {
            if (char === quote) quote = null
        } else if (char === '"' || char === "'") {
            quote = char
        } else if (
            char === '#' &&
            (index === 0 || /\s/.test(text[index - 1] ?? ''))
        ) {
            return text.slice(0, index)
        }
    }
    return text
}

function toLines(source: string): Line[] {
    const out: Line[] = []
    const raw = source.replace(/\t/g, '  ').split(/\r?\n/)
    for (let index = 0; index < raw.length; index += 1) {
        const original = raw[index] ?? ''
        if (/^---\s*$/.test(original) && out.length === 0) continue
        if (/^---\s*$/.test(original) || /^\.\.\.\s*$/.test(original)) {
            throw new YamlError(
                'Several YAML documents in one file are not supported.',
                index + 1
            )
        }
        const text = stripComment(original).trimEnd()
        if (text.trim() === '') continue
        out.push({
            indent: text.length - text.trimStart().length,
            text: text.trimStart(),
            no: index + 1,
        })
    }
    return out
}

interface State {
    lines: Line[]
    index: number
}

function parseBlock(state: State, indent: number): YamlValue {
    const line = state.lines[state.index]
    if (!line) return null
    if (line.text === '-' || line.text.startsWith('- '))
        return parseSequence(state, indent)
    return parseMapping(state, indent)
}

function parseSequence(state: State, indent: number): YamlValue[] {
    const items: YamlValue[] = []
    while (state.index < state.lines.length) {
        const line = state.lines[state.index]
        if (line === undefined) break
        if (
            line.indent !== indent ||
            !(line.text === '-' || line.text.startsWith('- '))
        )
            break
        const rest = line.text === '-' ? '' : line.text.slice(2).trimStart()
        const offset = line.text.length - rest.length
        if (rest === '') {
            state.index += 1
            const next = state.lines[state.index]
            items.push(
                next && next.indent > indent
                    ? parseBlock(state, next.indent)
                    : null
            )
        } else if (looksLikeKey(rest)) {
            // `- key: value` starts a map whose other keys sit at the column of `key`.
            state.lines[state.index] = {
                indent: indent + offset,
                text: rest,
                no: line.no,
            }
            items.push(parseMapping(state, indent + offset))
        } else {
            state.index += 1
            items.push(parseScalarOrFlow(rest, line.no))
        }
    }
    return items
}

function looksLikeKey(text: string): boolean {
    if (/^["'[{]/.test(text))
        return /^(["'])(?:(?!\1).)*\1\s*:(\s|$)/.test(text)
    return /^[^\s:#][^:]*:(\s|$)/.test(text)
}

function splitKey(text: string, no: number): { key: string; rest: string } {
    const quoted = /^(["'])((?:(?!\1).)*)\1\s*:(?:\s+(.*))?$/.exec(text)
    if (quoted) return { key: quoted[2] ?? '', rest: (quoted[3] ?? '').trim() }
    const match = /^([^:]+?):(?:\s+(.*))?$/.exec(text)
    if (!match) throw new YamlError('Expected “key: value”.', no)
    return { key: (match[1] ?? '').trim(), rest: (match[2] ?? '').trim() }
}

function parseMapping(state: State, indent: number): Record<string, YamlValue> {
    const map: Record<string, YamlValue> = {}
    while (state.index < state.lines.length) {
        const line = state.lines[state.index]
        if (line === undefined) break
        if (line.indent < indent) break
        if (line.indent > indent)
            throw new YamlError(
                'This line is indented more than the keys above it.',
                line.no
            )
        if (line.text === '-' || line.text.startsWith('- ')) break
        if (/^<<\s*:/.test(line.text))
            throw new YamlError('Merge keys (<<) are not supported.', line.no)
        const { key, rest } = splitKey(line.text, line.no)
        state.index += 1
        if (rest === '') {
            const next = state.lines[state.index]
            if (next && next.indent > indent)
                map[key] = parseBlock(state, next.indent)
            else if (
                next?.indent === indent &&
                (next.text === '-' || next.text.startsWith('- '))
            ) {
                map[key] = parseSequence(state, indent)
            } else map[key] = null
        } else if (
            rest === '|' ||
            rest === '>' ||
            rest === '|-' ||
            rest === '>-' ||
            rest === '|+' ||
            rest === '>+'
        ) {
            map[key] = parseTextBlock(state, indent, rest.startsWith('>'))
        } else {
            map[key] = parseScalarOrFlow(rest, line.no)
        }
    }
    return map
}

function parseTextBlock(state: State, indent: number, folded: boolean): string {
    const parts: string[] = []
    let blockIndent = -1
    while (state.index < state.lines.length) {
        const line = state.lines[state.index]
        if (line === undefined) break
        if (line.indent <= indent) break
        if (blockIndent === -1) blockIndent = line.indent
        parts.push(
            `${' '.repeat(Math.max(0, line.indent - blockIndent))}${line.text}`
        )
        state.index += 1
    }
    if (parts.length === 0 && blockIndent === -1) {
        return ''
    }
    return folded ? parts.join(' ') : parts.join('\n')
}

// ── scalars and flow collections ─────────────────────────────────────────────

function parseScalarOrFlow(text: string, no: number): YamlValue {
    if (text.startsWith('&') || text.startsWith('*')) {
        throw new YamlError('Anchors and aliases (&, *) are not supported.', no)
    }
    if (text.startsWith('!'))
        throw new YamlError('YAML tags are not supported.', no)
    if (text.startsWith('[') || text.startsWith('{')) {
        const parsed = parseFlow(text, 0, no)
        if (text.slice(parsed.end).trim() !== '')
            throw new YamlError(
                'Unexpected text after the closing bracket.',
                no
            )
        return parsed.value
    }
    return parseScalar(text)
}

export function parseScalar(raw: string): YamlValue {
    const text = raw.trim()
    if (text === '' || text === '~' || /^null$/i.test(text)) return null
    if (/^(true|yes|on)$/i.test(text) && /^true$/i.test(text)) return true
    if (/^false$/i.test(text)) return false
    if (/^-?\d+$/.test(text) && text.length < 16) return Number(text)
    if (/^-?\d*\.\d+$/.test(text)) return Number(text)
    const double = /^"((?:[^"\\]|\\.)*)"$/.exec(text)
    if (double)
        return (double[1] ?? '').replace(/\\(["\\nrt])/g, (_, char: string) =>
            char === 'n'
                ? '\n'
                : char === 'r'
                  ? '\r'
                  : char === 't'
                    ? '\t'
                    : char
        )
    const single = /^'((?:[^']|'')*)'$/.exec(text)
    if (single) return (single[1] ?? '').replace(/''/g, "'")
    return text
}

function parseFlow(
    text: string,
    start: number,
    no: number
): { value: YamlValue; end: number } {
    const open = text[start]
    const close = open === '[' ? ']' : '}'
    const items: YamlValue[] = []
    const map: Record<string, YamlValue> = {}
    let index = start + 1
    for (;;) {
        while (index < text.length && /\s/.test(text[index] ?? '')) index += 1
        if (index >= text.length)
            throw new YamlError('A bracket is never closed.', no)
        if (text[index] === close) {
            return { value: open === '[' ? items : map, end: index + 1 }
        }
        if (text[index] === ',') {
            index += 1
            continue
        }
        if (open === '[') {
            const item = parseFlowItem(text, index, no, [',', close])
            items.push(item.value)
            index = item.end
        } else {
            const keyPart = parseFlowItem(text, index, no, [':', ',', close])
            index = keyPart.end
            while (index < text.length && /\s/.test(text[index] ?? ''))
                index += 1
            if (text[index] === ':') {
                index += 1
                while (index < text.length && /\s/.test(text[index] ?? ''))
                    index += 1
                const valuePart = parseFlowItem(text, index, no, [',', close])
                map[textValue(keyPart.value)] = valuePart.value
                index = valuePart.end
            } else {
                map[textValue(keyPart.value)] = null
            }
        }
    }
}

function parseFlowItem(
    text: string,
    start: number,
    no: number,
    stops: string[]
): { value: YamlValue; end: number } {
    const char = text[start]
    if (char === '[' || char === '{') return parseFlow(text, start, no)
    if (char === '"' || char === "'") {
        let index = start + 1
        while (index < text.length) {
            if (text[index] === '\\' && char === '"') index += 2
            else if (text[index] === char) {
                if (char === "'" && text[index + 1] === "'") index += 2
                else break
            } else index += 1
        }
        return {
            value: parseScalar(text.slice(start, index + 1)),
            end: index + 1,
        }
    }
    let index = start
    while (index < text.length && !stops.includes(text[index] ?? '')) index += 1
    return { value: parseScalar(text.slice(start, index)), end: index }
}
