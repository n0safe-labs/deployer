import type { NetworkDnsRecord } from '@deployer/bff-contracts'

/**
 * The text a zone's records are exported as, answered once and without a browser: CSV, JSON and a
 * BIND-style zone file. The download itself (a Blob and a link) lives in `download.ts`.
 *
 * Every record is written, including the types this platform only reads (MX, SRV, CAA and the
 * rest), and those are marked, so the file is a faithful copy of what the provider holds. The CSV
 * and the zone file are written in the shapes the import reads back.
 */

export type ExportFormat = 'csv' | 'json' | 'bind'

export type ExportableRecord = Pick<
    NetworkDnsRecord,
    'type' | 'name' | 'content' | 'ttl' | 'proxied' | 'editable'
>

export const EXPORT_FORMATS: readonly {
    format: ExportFormat
    label: string
    extension: string
    mime: string
}[] = [
    {
        format: 'csv',
        label: 'CSV',
        extension: 'csv',
        mime: 'text/csv;charset=utf-8',
    },
    {
        format: 'json',
        label: 'JSON',
        extension: 'json',
        mime: 'application/json;charset=utf-8',
    },
    {
        format: 'bind',
        label: 'Zone file (BIND)',
        extension: 'zone',
        mime: 'text/plain;charset=utf-8',
    },
]

/** The longest piece a TXT string may have in a zone file; longer text is written as several pieces. */
export const TXT_CHUNK = 255

/**
 * One CSV field. A field with a comma, a quote, a line break, or a space at either end is wrapped
 * in quotes, and quotes inside it are doubled.
 */
export function csvField(value: string): string {
    const needsQuotes = /[",\r\n]/.test(value) || value !== value.trim()
    return needsQuotes ? `"${value.replace(/"/g, '""')}"` : value
}

/** A TTL as written in the CSV: 1 means the provider chooses, written `auto`. */
export function ttlWord(ttl: number): string {
    return ttl === 1 ? 'auto' : String(ttl)
}

function proxiedWord(proxied: boolean | null): string {
    return proxied === null ? '' : proxied ? 'true' : 'false'
}

export const CSV_HEADER = 'type,name,content,ttl,proxied,editable'

/** Header, then one line per record, each ending in a line feed. `proxied` is empty for a type with no proxy. */
export function toCsv(records: readonly ExportableRecord[]): string {
    const lines = records.map((record) =>
        [
            record.type,
            record.name,
            record.content,
            ttlWord(record.ttl),
            proxiedWord(record.proxied),
            record.editable ? 'true' : 'false',
        ]
            .map(csvField)
            .join(',')
    )
    return `${[CSV_HEADER, ...lines].join('\n')}\n`
}

/** A JSON array, two-space indented. `ttl` stays the provider's number (1 is automatic). */
export function toJson(records: readonly ExportableRecord[]): string {
    const list = records.map((record) => ({
        type: record.type,
        name: record.name,
        content: record.content,
        ttl: record.ttl,
        proxied: record.proxied,
        editable: record.editable,
    }))
    return `${JSON.stringify(list, null, 2)}\n`
}

/** A name written absolute, with its trailing dot. */
export function absoluteName(name: string): string {
    return `${name.trim().replace(/\.$/, '')}.`
}

/**
 * TXT text as zone-file strings: quoted, with `\` and `"` escaped, and cut into pieces of at most
 * 255 characters (the limit of one string), separated by a space.
 */
export function bindTxt(text: string): string {
    if (text === '') return '""'
    const pieces: string[] = []
    for (let index = 0; index < text.length; index += TXT_CHUNK) {
        const piece = text.slice(index, index + TXT_CHUNK)
        pieces.push(`"${piece.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    }
    return pieces.join(' ')
}

function bindContent(record: ExportableRecord): string {
    if (record.type === 'TXT') return bindTxt(record.content)
    if (record.type === 'CNAME') return absoluteName(record.content)
    return record.content
}

/** One zone-file line: `name [ttl] IN TYPE content`, then a comment for what is worth knowing. */
export function bindLine(record: ExportableRecord): string {
    const ttl = record.ttl === 1 ? '' : ` ${String(record.ttl)}`
    const line = `${absoluteName(record.name)}${ttl} IN ${record.type} ${bindContent(record)}`
    const notes: string[] = []
    if (record.proxied === true) notes.push('proxied')
    if (!record.editable) notes.push('read-only here')
    return notes.length === 0 ? line : `${line} ; ${notes.join(', ')}`
}

/** A zone file: a short header in comments, `$ORIGIN`, then one line per record. */
export function toBind(
    zoneName: string,
    records: readonly ExportableRecord[]
): string {
    const zone = zoneName.trim().replace(/\.$/, '')
    const count = `${String(records.length)} ${records.length === 1 ? 'record' : 'records'}`
    const header = [
        `; ${zone}: ${count}`,
        '; Written by Deployer. A line with no TTL uses the provider’s automatic TTL.',
        '; “proxied” marks a record served through the provider’s proxy; “read-only here” marks a type this platform does not edit.',
        `$ORIGIN ${zone}.`,
    ]
    return `${[...header, ...records.map(bindLine)].join('\n')}\n`
}

/** The file name for an export: `<zone>-records.<extension>`, with anything unsafe replaced. */
export function exportFileName(zoneName: string, format: ExportFormat): string {
    const safe =
        zoneName
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9.-]/g, '_') || 'zone'
    const entry = EXPORT_FORMATS.find(
        (candidate) => candidate.format === format
    )
    return `${safe}-records.${entry?.extension ?? 'txt'}`
}

export interface ExportFile {
    fileName: string
    mime: string
    text: string
}

export function buildExport(
    format: ExportFormat,
    zoneName: string,
    records: readonly ExportableRecord[]
): ExportFile {
    const entry = EXPORT_FORMATS.find(
        (candidate) => candidate.format === format
    )
    const text =
        format === 'csv'
            ? toCsv(records)
            : format === 'json'
              ? toJson(records)
              : toBind(zoneName, records)
    return {
        fileName: exportFileName(zoneName, format),
        mime: entry?.mime ?? 'text/plain;charset=utf-8',
        text,
    }
}
