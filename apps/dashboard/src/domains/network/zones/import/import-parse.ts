import type { NetworkDnsRecordType } from '@deployer/bff-contracts'

import { RECORD_TYPES, contentError } from '../../core/records'

import {
    isWithinZone,
    normalizeHost,
    recordNameError,
    toFqdn,
} from '../models/zone-model'

/**
 * Reads pasted or chosen text into records, one line at a time and strictly: a line is either a
 * record this platform can write, a type it only reads (listed and skipped), or invalid with the
 * reason. Nothing is guessed and nothing is dropped silently.
 *
 * Two shapes are understood and told apart from the first line:
 *  - CSV, with a header `type,name,content,ttl,proxied` (columns are found by name, extra columns
 *    such as `editable` are ignored) or, with no header, those five columns in that order;
 *  - zone-file lines `name [ttl] [IN] TYPE content`, with `$ORIGIN`, `$TTL`, `;` comments, quoted
 *    TXT strings and `( … )` continuations.
 *
 * Names: `@` is the zone itself; a name with a trailing dot is absolute and must be inside the
 * zone; any other name is relative (`www`) unless it already ends with the zone, as in the Add
 * record form.
 */

export type ImportFormat = 'csv' | 'bind'

export type ParsedRow =
    | {
          status: 'ok'
          line: number
          type: NetworkDnsRecordType
          /** The full name, lowercase, no trailing dot. */
          name: string
          content: string
          /** Seconds; 1 is automatic. */
          ttl: number
          /** Null for TXT. For the other types, what the text asked for (false when it did not say). */
          proxied: boolean | null
          note: string | undefined
      }
    | {
          status: 'managed'
          line: number
          type: string
          name: string
          content: string
      }
    | { status: 'invalid'; line: number; raw: string; reason: string }

export interface ParsedImport {
    format: ImportFormat
    rows: ParsedRow[]
}

/** Record types that exist but are not written here; their lines are listed and skipped. */
const MANAGED_TYPES: ReadonlySet<string> = new Set([
    'MX',
    'SRV',
    'CAA',
    'NS',
    'SOA',
    'PTR',
    'DS',
    'DNSKEY',
    'TLSA',
    'SSHFP',
    'NAPTR',
    'HTTPS',
    'SVCB',
    'LOC',
    'CERT',
    'URI',
    'SPF',
    'DNAME',
])

export const MANAGED_REASON = 'Managed elsewhere, skipped'

const TRUE_WORDS: ReadonlySet<string> = new Set([
    'true',
    'yes',
    'y',
    '1',
    'on',
    'proxied',
])
const FALSE_WORDS: ReadonlySet<string> = new Set([
    '',
    'false',
    'no',
    'n',
    '0',
    'off',
    'not proxied',
])

const MIN_TTL = 60
const MAX_TTL = 86400

// ─── Shared checks ────────────────────────────────────────────────────────

/** A TTL written in the text, as seconds, or why it cannot be used. Empty and `auto` mean automatic (1). */
export function parseTtl(
    text: string
): { ok: true; ttl: number } | { ok: false; reason: string } {
    const word = text.trim().toLowerCase()
    if (word === '' || word === 'auto' || word === '1')
        return { ok: true, ttl: 1 }
    if (/^\d+$/.test(word)) {
        const seconds = Number(word)
        if (seconds >= MIN_TTL && seconds <= MAX_TTL)
            return { ok: true, ttl: seconds }
    }
    return {
        ok: false,
        reason: `“${text.trim()}” is not a TTL. Use auto, or ${String(MIN_TTL)} to ${String(MAX_TTL)} seconds`,
    }
}

/** A proxied flag written in the text: true, false, or why it cannot be read. */
export function parseProxied(
    text: string
): { ok: true; proxied: boolean } | { ok: false; reason: string } {
    const word = text.trim().toLowerCase()
    if (TRUE_WORDS.has(word)) return { ok: true, proxied: true }
    if (FALSE_WORDS.has(word)) return { ok: true, proxied: false }
    return {
        ok: false,
        reason: `“${text.trim()}” is not true or false for the proxied column`,
    }
}

interface RowInput {
    line: number
    raw: string
    type: string
    name: string
    /** The name had a trailing dot. */
    nameAbsolute: boolean
    content: string
    ttl: string
    proxied: string
    zoneName: string
}

function invalid(input: RowInput, reason: string): ParsedRow {
    return { status: 'invalid', line: input.line, raw: input.raw, reason }
}

/** The one place a line becomes a record: type, name, content, TTL and proxied, each checked. */
function build(input: RowInput): ParsedRow {
    const type = input.type.trim().toUpperCase()
    if (type === '') return invalid(input, 'The line has no record type')

    const nameText = input.name.trim()
    if (MANAGED_TYPES.has(type)) {
        return {
            status: 'managed',
            line: input.line,
            type,
            name: nameText === '' ? '' : toFqdn(nameText, input.zoneName),
            content: input.content.trim(),
        }
    }
    const recordType = RECORD_TYPES.find((entry) => entry === type)
    if (recordType === undefined) {
        return invalid(
            input,
            `“${input.type.trim()}” is not a record type this platform knows`
        )
    }

    if (nameText === '')
        return invalid(input, 'The line has no name. Use @ for the zone itself')
    let fqdn: string
    if (input.nameAbsolute) {
        fqdn = normalizeHost(nameText)
        if (!isWithinZone(fqdn, input.zoneName)) {
            return invalid(
                input,
                `${fqdn} is not inside ${normalizeHost(input.zoneName)}`
            )
        }
    } else {
        fqdn = toFqdn(nameText, input.zoneName)
    }
    const nameProblem = recordNameError(fqdn, input.zoneName)
    if (nameProblem !== undefined) return invalid(input, nameProblem)

    let content = input.content.trim()
    if (recordType === 'CNAME') {
        content =
            content === '@'
                ? normalizeHost(input.zoneName)
                : content.replace(/\.$/, '')
    }
    const contentProblem = contentError(recordType, content)
    if (contentProblem !== undefined) return invalid(input, contentProblem)

    const ttl = parseTtl(input.ttl)
    if (!ttl.ok) return invalid(input, ttl.reason)

    let proxied: boolean | null = null
    if (recordType === 'TXT') {
        const asked = parseProxied(input.proxied)
        if (asked.ok && asked.proxied) {
            return invalid(input, 'A TXT record cannot be proxied')
        }
    } else {
        const asked = parseProxied(input.proxied)
        if (!asked.ok) return invalid(input, asked.reason)
        proxied = asked.proxied
    }

    let seconds = ttl.ttl
    let note: string | undefined
    if (proxied === true && seconds !== 1) {
        seconds = 1
        note = 'A proxied record uses an automatic TTL'
    }

    return {
        status: 'ok',
        line: input.line,
        type: recordType,
        name: fqdn,
        content,
        ttl: seconds,
        proxied,
        note,
    }
}

// ─── Format ───────────────────────────────────────────────────────────────

const KNOWN_TYPE_WORDS: ReadonlySet<string> = new Set([
    ...RECORD_TYPES,
    ...MANAGED_TYPES,
])

/** CSV when the first line is a header with `type` and `content`, or starts with a record type and commas; else zone-file lines. */
export function detectFormat(text: string): ImportFormat {
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (
            trimmed === '' ||
            trimmed.startsWith(';') ||
            trimmed.startsWith('#')
        )
            continue
        if (trimmed.startsWith('$')) return 'bind'
        const lower = trimmed.toLowerCase()
        if (/^"?type"?\s*,/.test(lower) && lower.includes('content'))
            return 'csv'
        const head = (trimmed.split(',')[0] ?? '')
            .trim()
            .replace(/^"|"$/g, '')
            .toUpperCase()
        if (trimmed.includes(',') && KNOWN_TYPE_WORDS.has(head)) return 'csv'
        return 'bind'
    }
    return 'bind'
}

// ─── CSV ──────────────────────────────────────────────────────────────────

interface CsvRow {
    line: number
    raw: string
    fields: string[]
    error: string | undefined
}

/**
 * Records and fields with quotes honoured: a quoted field may hold commas and line breaks, and
 * `""` inside it is one quote. Blank lines and lines starting with `#` are skipped. A quote in the
 * middle of an unquoted field, or text after a closing quote, marks the row as broken.
 */
export function parseCsv(text: string): CsvRow[] {
    const rows: CsvRow[] = []
    let fields: string[] = []
    let field = ''
    let inQuotes = false
    let closed = false
    let line = 1
    let rowLine = 1
    let start = 0
    let broken: string | undefined

    const endRow = (end: number) => {
        fields.push(field)
        const raw = text.slice(start, end).replace(/\r$/, '')
        const trimmed = raw.trim()
        if (trimmed !== '' && !trimmed.startsWith('#')) {
            rows.push({ line: rowLine, raw, fields, error: broken })
        }
        fields = []
        field = ''
        closed = false
        broken = undefined
    }

    for (let index = 0; index < text.length; index += 1) {
        const ch = text.charAt(index)
        if (inQuotes) {
            if (ch === '"') {
                if (text.charAt(index + 1) === '"') {
                    field += '"'
                    index += 1
                } else {
                    inQuotes = false
                    closed = true
                }
            } else {
                if (ch === '\n') line += 1
                field += ch
            }
            continue
        }
        if (ch === '\n') {
            endRow(index)
            line += 1
            rowLine = line
            start = index + 1
        } else if (ch === '\r') {
            continue
        } else if (ch === ',') {
            fields.push(field)
            field = ''
            closed = false
        } else if (ch === '"') {
            if (field.trim() === '' && !closed) {
                inQuotes = true
                field = ''
            } else {
                broken ??=
                    'A quote in the middle of a value. Wrap the whole value in quotes'
                field += ch
            }
        } else {
            if (closed && ch.trim() !== '') {
                broken ??= 'Text after the closing quote of a value'
            }
            field += ch
        }
    }
    if (inQuotes) broken ??= 'A quoted value is never closed'
    if (start < text.length) endRow(text.length)
    return rows
}

interface Columns {
    type: number
    name: number
    content: number
    ttl: number
    proxied: number
}

const DEFAULT_COLUMNS: Columns = {
    type: 0,
    name: 1,
    content: 2,
    ttl: 3,
    proxied: 4,
}

function parseCsvText(text: string, zoneName: string): ParsedRow[] {
    const csv = parseCsv(text)
    const first = csv[0]
    const names = first?.fields.map((value) => value.trim().toLowerCase()) ?? []
    const hasHeader = names.includes('type') && names.includes('content')
    const columns: Columns = hasHeader
        ? {
              type: names.indexOf('type'),
              name: names.indexOf('name'),
              content: names.indexOf('content'),
              ttl: names.indexOf('ttl'),
              proxied: names.indexOf('proxied'),
          }
        : DEFAULT_COLUMNS
    const rows: ParsedRow[] = []
    if (hasHeader && first !== undefined && columns.name < 0) {
        return [
            {
                status: 'invalid',
                line: first.line,
                raw: first.raw,
                reason: 'The header needs type, name and content columns',
            },
        ]
    }
    for (const row of hasHeader ? csv.slice(1) : csv) {
        const at = (column: number): string =>
            column < 0 ? '' : (row.fields[column] ?? '')
        const typeWord = at(columns.type).trim().toUpperCase()
        // A type this platform only lists is skipped whatever its value looks like: the value is
        // never written, so a quote that breaks the CSV shape is not a reason to hide the line.
        if (row.error !== undefined && !MANAGED_TYPES.has(typeWord)) {
            rows.push({
                status: 'invalid',
                line: row.line,
                raw: row.raw,
                reason: row.error,
            })
            continue
        }
        if (!hasHeader && row.fields.length > 5) {
            rows.push({
                status: 'invalid',
                line: row.line,
                raw: row.raw,
                reason: 'Too many columns. Expected type,name,content,ttl,proxied',
            })
            continue
        }
        if (row.fields.length < 3) {
            rows.push({
                status: 'invalid',
                line: row.line,
                raw: row.raw,
                reason: 'Needs at least type, name and content',
            })
            continue
        }
        const name = at(columns.name).trim()
        rows.push(
            build({
                line: row.line,
                raw: row.raw,
                type: at(columns.type),
                name,
                nameAbsolute: name.endsWith('.'),
                content: at(columns.content),
                ttl: at(columns.ttl),
                proxied: at(columns.proxied),
                zoneName,
            })
        )
    }
    return rows
}

// ─── Zone file ────────────────────────────────────────────────────────────

interface Logical {
    line: number
    raw: string
    text: string
    comment: string
    /** The physical line started with white space: the name is the previous line's. */
    leading: boolean
    error: string | undefined
}

/** Cut a line at the first `;` outside quotes, and count the brackets outside quotes. */
function scanLine(source: string): {
    text: string
    comment: string
    depth: number
    open: boolean
} {
    let text = ''
    let inQuotes = false
    let depth = 0
    for (let index = 0; index < source.length; index += 1) {
        const ch = source.charAt(index)
        if (inQuotes) {
            text += ch
            if (ch === '\\') {
                text += source.charAt(index + 1)
                index += 1
            } else if (ch === '"') {
                inQuotes = false
            }
            continue
        }
        if (ch === '"') {
            inQuotes = true
            text += ch
        } else if (ch === ';') {
            return {
                text,
                comment: source.slice(index + 1),
                depth,
                open: false,
            }
        } else if (ch === '(') {
            depth += 1
            text += ' '
        } else if (ch === ')') {
            depth -= 1
            text += ' '
        } else {
            text += ch
        }
    }
    return { text, comment: '', depth, open: inQuotes }
}

function logicalLines(text: string): Logical[] {
    const out: Logical[] = []
    let current: Logical | undefined
    let depth = 0
    const physical = text.split(/\r?\n/)
    for (let index = 0; index < physical.length; index += 1) {
        const source = physical[index] ?? ''
        const scanned = scanLine(source)
        if (current === undefined) {
            current = {
                line: index + 1,
                raw: source,
                text: scanned.text,
                comment: scanned.comment,
                leading: /^\s/.test(source) && scanned.text.trim() !== '',
                error: scanned.open
                    ? 'A quoted string is never closed'
                    : undefined,
            }
        } else {
            current.raw += `\n${source}`
            current.text += ` ${scanned.text}`
            current.comment += ` ${scanned.comment}`
            if (scanned.open)
                current.error ??= 'A quoted string is never closed'
        }
        depth += scanned.depth
        if (depth <= 0) {
            out.push(current)
            current = undefined
            depth = 0
        }
    }
    if (current !== undefined) {
        current.error ??= 'A “(” is never closed'
        out.push(current)
    }
    return out
}

/** White space separated words; a quoted string stays one word, quotes included. Undefined when a quote never closes. */
function tokenize(text: string): string[] | undefined {
    const tokens: string[] = []
    let current = ''
    let inQuotes = false
    for (let index = 0; index < text.length; index += 1) {
        const ch = text.charAt(index)
        if (inQuotes) {
            current += ch
            if (ch === '\\') {
                current += text.charAt(index + 1)
                index += 1
            } else if (ch === '"') {
                inQuotes = false
            }
        } else if (/\s/.test(ch)) {
            if (current !== '') tokens.push(current)
            current = ''
        } else {
            if (ch === '"') inQuotes = true
            current += ch
        }
    }
    if (inQuotes) return undefined
    if (current !== '') tokens.push(current)
    return tokens
}

function isQuoted(token: string): boolean {
    return token.length >= 2 && token.startsWith('"') && token.endsWith('"')
}

/** The text inside zone-file quotes: `\"` and `\\` become the character, `\DDD` the character with that code. */
function unquote(token: string): string {
    return token
        .slice(1, -1)
        .replace(/\\(\d{3}|[\s\S])/g, (_match, code: string) =>
            /^\d{3}$/.test(code) ? String.fromCharCode(Number(code)) : code
        )
}

const CLASSES: ReadonlySet<string> = new Set(['CH', 'HS', 'CS'])

function parseBindText(text: string, zoneName: string): ParsedRow[] {
    const rows: ParsedRow[] = []
    const zone = normalizeHost(zoneName)
    let previousOwner: string | undefined
    let defaultTtl = ''

    for (const logical of logicalLines(text)) {
        const body = logical.text.trim()
        if (body === '' && logical.error === undefined) continue
        const fail = (reason: string) => {
            rows.push({
                status: 'invalid',
                line: logical.line,
                raw: logical.raw,
                reason,
            })
        }
        if (logical.error !== undefined) {
            fail(logical.error)
            continue
        }

        if (body.startsWith('$')) {
            const words = body.split(/\s+/)
            const directive = (words[0] ?? '').toUpperCase()
            if (directive === '$ORIGIN') {
                if (normalizeHost(words[1] ?? '') !== zone) {
                    fail(
                        `The $ORIGIN is not ${zone}. Only this zone can be imported`
                    )
                }
            } else if (directive === '$TTL') {
                const ttl = parseTtl(words[1] ?? '')
                if (ttl.ok && (words[1] ?? '') !== '')
                    defaultTtl = words[1] ?? ''
                else
                    fail('The $TTL is not a number of seconds from 60 to 86400')
            } else {
                fail(`${directive} is not supported`)
            }
            continue
        }

        const tokens = tokenize(logical.text)
        if (tokens === undefined) {
            fail('A quoted string is never closed')
            continue
        }

        let cursor = 0
        let owner: string | undefined
        if (logical.leading) {
            owner = previousOwner
            if (owner === undefined) {
                fail(
                    'This line has no name and there is no earlier line to take it from'
                )
                continue
            }
        } else {
            owner = tokens[cursor]
            cursor += 1
            previousOwner = owner
        }
        if (owner === undefined) {
            fail('The line has no name')
            continue
        }

        let ttlText: string | undefined
        let classProblem: string | undefined
        for (let pass = 0; pass < 2; pass += 1) {
            const token = tokens[cursor]
            if (token === undefined) break
            if (/^\d+$/.test(token) && ttlText === undefined) {
                ttlText = token
                cursor += 1
            } else if (token.toUpperCase() === 'IN') {
                cursor += 1
            } else if (CLASSES.has(token.toUpperCase())) {
                classProblem = 'Only the IN class is supported'
                break
            } else {
                break
            }
        }
        if (classProblem !== undefined) {
            fail(classProblem)
            continue
        }

        const typeToken = tokens[cursor]
        cursor += 1
        if (typeToken === undefined) {
            fail('The line has no record type')
            continue
        }
        const type = typeToken.toUpperCase()
        const rest = tokens.slice(cursor)

        let content = rest.join(' ')
        if (type === 'TXT') {
            if (rest.length === 0) {
                fail('A TXT record needs text')
                continue
            }
            if (rest.every(isQuoted)) {
                content = rest.map(unquote).join('')
            } else if (rest.length === 1 && !(rest[0] ?? '').includes('"')) {
                content = rest[0] ?? ''
            } else {
                fail('Put the text of a TXT record in double quotes')
                continue
            }
        } else if (type === 'A' || type === 'AAAA' || type === 'CNAME') {
            if (rest.length !== 1) {
                fail(`A ${type} record takes one value, with no spaces`)
                continue
            }
            content = rest[0] ?? ''
            if (type === 'CNAME') {
                if (content === '@') content = zone
                else if (content.endsWith('.')) content = content.slice(0, -1)
                else if (!content.includes('.')) content = `${content}.${zone}`
                else {
                    fail(
                        `Write the CNAME target ${content} with a trailing dot (${content}.) so it is not read as inside ${zone}`
                    )
                    continue
                }
            }
        }

        const proxied = /\bnot proxied\b/i.test(logical.comment)
            ? ''
            : /\bproxied\b/i.test(logical.comment)
              ? 'true'
              : ''
        rows.push(
            build({
                line: logical.line,
                raw: logical.raw,
                type,
                name: owner,
                nameAbsolute: owner.endsWith('.'),
                content,
                ttl: ttlText ?? defaultTtl,
                proxied,
                zoneName,
            })
        )
    }
    return rows
}

// ─── Entry ────────────────────────────────────────────────────────────────

/** Read the text in the given format, or the one the first line points to. Empty text gives no rows. */
export function parseImport(
    text: string,
    zoneName: string,
    format?: ImportFormat
): ParsedImport {
    const chosen = format ?? detectFormat(text)
    if (text.trim() === '') return { format: chosen, rows: [] }
    return {
        format: chosen,
        rows:
            chosen === 'csv'
                ? parseCsvText(text, zoneName)
                : parseBindText(text, zoneName),
    }
}
