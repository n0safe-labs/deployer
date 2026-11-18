/**
 * One CSV export contract (AUDIT P0-8, 35 §3).
 *
 * Every export names itself: the first lines are `#` comments carrying the
 * route, the filters that were active, how many rows were written, the cap and
 * when the file was generated. The filename carries the same date and filter
 * slug, so two exports of different filters cannot collide on a ticket.
 *
 * The cap is enforced here, before formatting: a caller cannot export more rows
 * than it asked for.
 */

export type ExportScalar = string | number | boolean | null | undefined
export type ExportFilters = Readonly<Record<string, ExportScalar>>

export interface ExportHeaderInput {
    /** Product name; defaults to `deployer`. */
    product?: string
    /** Route or surface the rows came from. */
    route: string
    filters?: ExportFilters
    /** Rows actually written to the file. */
    rows: number
    /** Rows that matched before the cap; only printed when larger than `rows`. */
    matched?: number
    /** Hard maximum the caller allowed. */
    cap?: number
    /** Whether the cap cut the result; inferred from `rows >= cap` when omitted. */
    capReached?: boolean
    generated?: Date
    notes?: readonly string[]
}

export interface ExportFileNameInput {
    filters?: ExportFilters
    generated?: Date
    extension?: string
}

export interface ExportRowsOptions {
    product?: string
    route: string
    /** Filename base, without date, filter slug or extension. */
    filename: string
    filters?: ExportFilters
    /** Hard maximum number of rows written. */
    cap?: number
    /** Columns in order; defaults to the keys of the first written row. */
    columns?: readonly string[]
    generated?: Date
}

export interface CsvExport {
    csv: string
    filename: string
    rows: number
    cap?: number
    truncated: boolean
}

/** `YYYY-MM-DD` in UTC. */
export function exportDate(generated: Date = new Date()): string {
    return generated.toISOString().slice(0, 10)
}

/**
 * `action=role-change env=prod` for the header; blank values are omitted so an
 * unfilled filter reads as "no filter" instead of `action=`.
 */
export function filterLabel(filters?: ExportFilters): string {
    const parts = filterParts(filters)
    return parts.length === 0
        ? 'none'
        : parts.map(([key, value]) => `${key}=${value}`).join(' ')
}

/**
 * The filename-safe form of the same filters: `action=role-change&env=prod`.
 */
export function exportFilterSlug(filters?: ExportFilters): string {
    return filterParts(filters)
        .map(([key, value]) => `${filenameSlug(key)}=${filenameSlug(value)}`)
        .join('&')
}

/** `<base>-<date>[-<filter slug>].<extension>` */
export function exportFilename(
    base: string,
    { filters, generated, extension = 'csv' }: ExportFileNameInput = {}
): string {
    const slug = exportFilterSlug(filters)
    return `${[base, exportDate(generated), slug].filter(Boolean).join('-')}.${extension}`
}

/** The `#` comment block that precedes every export. */
export function exportHeader(input: ExportHeaderInput): string {
    const generated = input.generated ?? new Date()
    const lines = [
        `# product: ${input.product ?? 'deployer'}`,
        `# route: ${oneLine(input.route)}`,
        `# filters: ${filterLabel(input.filters)}`,
        `# rows: ${String(input.rows)}`,
    ]
    if (input.cap !== undefined) {
        const hit = input.capReached ?? input.rows >= input.cap
        const detail =
            input.matched !== undefined && input.matched > input.rows
                ? `${String(input.rows)} of ${String(input.matched)} matching`
                : hit
                  ? 'reached'
                  : 'not reached'
        lines.push(`# cap: ${String(input.cap)} (${detail})`)
    }
    lines.push(`# generated: ${generated.toISOString()}`)
    for (const note of input.notes ?? []) lines.push(`# ${oneLine(note)}`)
    return lines.join('\n')
}

/**
 * Prepend the header block to CSV a server already produced. Used where the
 * rows live behind the API and the client only holds the formatted document.
 */
export function withCsvHeader(csv: string, input: ExportHeaderInput): string {
    return `${exportHeader(input)}\n${csv}`
}

/**
 * Format client-side rows as CSV, capped and self-describing.
 *
 * `truncated` is true only when rows were actually dropped: a cap of 5000 and
 * 42 rows is not a truncation.
 */
export function exportRows(
    rows: readonly Readonly<Record<string, unknown>>[],
    options: ExportRowsOptions
): CsvExport {
    const generated = options.generated ?? new Date()
    const matched = rows.length
    const limit =
        options.cap === undefined ? matched : Math.min(options.cap, matched)
    const selected = rows.slice(0, limit)
    const columns = options.columns ?? Object.keys(selected[0] ?? {})
    const body = [
        columns.map(csvCell).join(','),
        ...selected.map((row) =>
            columns.map((name) => csvCell(row[name])).join(',')
        ),
    ].join('\n')
    const truncated = selected.length < matched
    return {
        csv: withCsvHeader(body, {
            product: options.product,
            route: options.route,
            filters: options.filters,
            rows: selected.length,
            matched,
            cap: options.cap,
            capReached: truncated,
            generated,
        }),
        filename: exportFilename(options.filename, {
            filters: options.filters,
            generated,
        }),
        rows: selected.length,
        cap: options.cap,
        truncated,
    }
}

function filterParts(filters?: ExportFilters): [string, string][] {
    if (!filters) return []
    return Object.entries(filters).flatMap(([key, value]) => {
        if (value === undefined || value === null) return []
        const text = String(value).trim()
        if (text === '') return []
        return [[oneLine(key), oneLine(text)] as [string, string]]
    })
}

/** A header value must stay on one line: a newline in a filter would forge a row. */
function oneLine(value: string): string {
    return value.replace(/[\r\n]+/g, ' ')
}

function csvCell(value: unknown): string {
    const text =
        value === null || value === undefined
            ? ''
            : value instanceof Date
              ? value.toISOString()
              : typeof value === 'string' ||
                  typeof value === 'number' ||
                  typeof value === 'boolean'
                ? String(value)
                : JSON.stringify(value)
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Make a value safe to put in a filename segment. */
export function filenameSlug(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
}
