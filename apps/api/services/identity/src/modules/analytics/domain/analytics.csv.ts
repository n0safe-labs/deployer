/**
 * Render the stored report sections as one wide CSV.
 *
 * ── WHY LONG-FORM IS NOT USED ──────────────────────────────────────────────
 * Each section is a list of rows with its own columns. Emitting `section,json` would open in a
 * spreadsheet but be useless to sort or chart. A union of the columns keeps every section in one
 * table: a row leaves cells blank where its section has no such field.
 *
 * Nested values are JSON, which is the only lossless cell representation for a series point.
 */
export function csvOfReportContent(content: unknown): string {
    const sections = sectionRowsOf(content)
    if (sections.length === 0) return 'section\r\n'

    const columns = [...new Set(sections.flatMap(({ row }) => Object.keys(row)))]
    const lines = [
        ['section', ...columns].map(escape).join(','),
        ...sections.map(({ section, row }) =>
            [
                section,
                ...columns.map((column) => cellOf(row[column])),
            ]
                .map(escape)
                .join(',')
        ),
    ]
    return `${lines.join('\r\n')}\r\n`
}

function sectionRowsOf(
    content: unknown
): { section: string; row: Record<string, unknown> }[] {
    if (content === null || typeof content !== 'object') return []
    return Object.entries(content).flatMap(([section, value]) =>
        Array.isArray(value)
            ? value
                  .filter(
                      (row): row is Record<string, unknown> =>
                          row !== null && typeof row === 'object'
                  )
                  .map((row) => ({ section, row }))
            : []
    )
}

function cellOf(value: unknown): string {
    if (value === undefined || value === null) return ''
    if (value instanceof Date) return value.toISOString()
    if (typeof value === 'string') return value
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return value.toString()
    }
    return JSON.stringify(value)
}

function escape(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}
