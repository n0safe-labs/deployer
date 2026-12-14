import { csvOfReportContent } from './analytics.csv'

/**
 * Render a stored report to the file a scheduled delivery carries.
 *
 * CSV is the default. PDF goes through the `reportRenderer` declaration below,
 * which is deliberately dependency-free: a scheduled report is text and tables,
 * and a small standards-compliant PDF writer keeps the mail path free of a
 * heavyweight rendering dependency.
 */
export type ReportFileFormat = 'csv' | 'pdf' | 'json'

export type RenderedReportFile = {
    readonly filename: string
    readonly mediaType: string
    readonly text: string
    readonly sizeBytes: number
}

const PAGE_WIDTH = 612
const PAGE_HEIGHT = 792
const MARGIN = 50
const LINE_HEIGHT = 12
const LINES_PER_PAGE = 52
const MAX_LINE = 100

function escapePdfText(value: string): string {
    return value
        .replace(/[^\x20-\x7E]/g, '?')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)')
}

function wrappedLines(value: string): string[] {
    const text = value.replace(/\s+/g, ' ').trim()
    if (text === '') return ['']
    const lines: string[] = []
    let rest = text
    while (rest.length > MAX_LINE) {
        const cut = rest.lastIndexOf(' ', MAX_LINE)
        const at = cut > 20 ? cut : MAX_LINE
        lines.push(rest.slice(0, at))
        rest = rest.slice(at).trimStart()
    }
    lines.push(rest)
    return lines
}

function contentLines(content: unknown, title: string): string[] {
    const lines: string[] = [title, '']
    if (content === null || typeof content !== 'object') {
        lines.push(String(content))
        return lines
    }
    for (const [section, value] of Object.entries(content)) {
        if (Array.isArray(value)) {
            lines.push(`${section} (${String(value.length)} rows)`)
            for (const row of value) {
                lines.push(`  ${JSON.stringify(row)}`)
            }
            lines.push('')
        } else {
            lines.push(`${section}: ${JSON.stringify(value)}`)
        }
    }
    return lines.flatMap(wrappedLines)
}

/**
 * A minimal, valid PDF 1.4 document with one text column.
 *
 * The object table is built first and serialised with real byte offsets, which
 * is what every reader needs to open it. Text is escaped; non-ASCII is replaced
 * rather than mis-encoded with the standard Helvetica font.
 */
export function pdfOfReportContent(content: unknown, title: string): string {
    const lines = contentLines(content, title)
    const pages: string[][] = []
    for (let index = 0; index < lines.length; index += LINES_PER_PAGE) {
        pages.push(lines.slice(index, index + LINES_PER_PAGE))
    }
    if (pages.length === 0) pages.push([''])

    const pageIds = pages.map((_, index) => String(4 + index * 2))
    const contentIds = pages.map((_, index) => String(5 + index * 2))
    const objects: string[] = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Kids [${pageIds
            .map((id) => `${id} 0 R`)
            .join(' ')}] /Count ${String(pageIds.length)} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]

    pages.forEach((pageLines, index) => {
        const text = pageLines
            .map((line) => `(${escapePdfText(line)}) Tj T*`)
            .join('\n')
        const stream = `BT\n/F1 9 Tf\n${String(LINE_HEIGHT)} TL\n${String(
            MARGIN
        )} ${String(PAGE_HEIGHT - MARGIN)} Td\n${text}\nET`
        objects.push(
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(
                PAGE_WIDTH
            )} ${String(
                PAGE_HEIGHT
            )}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${
                contentIds[index] ?? '0'
            } 0 R >>`
        )
        objects.push(
            `<< /Length ${String(Buffer.byteLength(stream, 'latin1'))} >>\nstream\n${stream}\nendstream`
        )
    })

    let output = '%PDF-1.4\n'
    const offsets: number[] = []
    objects.forEach((body, index) => {
        offsets.push(Buffer.byteLength(output, 'latin1'))
        output += `${String(index + 1)} 0 obj\n${body}\nendobj\n`
    })
    const xrefOffset = Buffer.byteLength(output, 'latin1')
    output += `xref\n0 ${String(objects.length + 1)}\n`
    output += '0000000000 65535 f \n'
    for (const offset of offsets) {
        output += `${String(offset).padStart(10, '0')} 00000 n \n`
    }
    output += `trailer\n<< /Size ${String(
        objects.length + 1
    )} /Root 1 0 R >>\nstartxref\n${String(xrefOffset)}\n%%EOF\n`
    return output
}

/** Render one report file. `json` remains for a caller that asks for it explicitly. */
export function renderReportFile(input: {
    readonly format: ReportFileFormat
    readonly content: unknown
    readonly title: string
    readonly baseName: string
}): RenderedReportFile {
    if (input.format === 'csv') {
        const text = csvOfReportContent(input.content)
        return {
            filename: `${input.baseName}.csv`,
            mediaType: 'text/csv; charset=utf-8',
            text,
            sizeBytes: Buffer.byteLength(text, 'utf8'),
        }
    }
    if (input.format === 'pdf') {
        const text = pdfOfReportContent(input.content, input.title)
        return {
            filename: `${input.baseName}.pdf`,
            mediaType: 'application/pdf',
            text,
            sizeBytes: Buffer.byteLength(text, 'latin1'),
        }
    }
    const text = JSON.stringify(input.content ?? {}, null, 2)
    return {
        filename: `${input.baseName}.json`,
        mediaType: 'application/json; charset=utf-8',
        text,
        sizeBytes: Buffer.byteLength(text, 'utf8'),
    }
}
