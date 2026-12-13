import { currencyExponent, minorToDecimalString } from './money'

/**
 * Dependency-free invoice PDF rendering (`D07`).
 *
 * ── WHY NO LIBRARY ─────────────────────────────────────────────────────────
 * The BFF has no PDF dependency in its manifest (invoices export CSV today),
 * and an invoice is a fixed text layout: header, two identity blocks, a
 * line table and totals. A minimal PDF 1.4 writer (catalog/pages/page/font
 * objects plus a content stream per page, with a computed xref table) keeps
 * that layout inspectable and dependency-free, which is the same trade the
 * Stripe provider makes with raw `fetch`. Text is restricted to Latin-1
 * printable characters (anything else becomes `?`) because the built-in
 * Helvetica font in a dependency-free writer is WinAnsi-only; names and
 * numbers fold rather than corrupting the stream.
 *
 * ── WHY THE IDENTITY FIELDS ARE REQUIRED BY THE TYPE ───────────────────────
 * `seller.taxId` and `buyer.taxId` are non-empty strings on the input type,
 * and the service refuses (typed error naming the exact missing setting)
 * before calling this renderer — so a rendered PDF can never carry a blank
 * tax identity. This module never invents a fallback label for them.
 */

export type InvoicePdfParty = {
    readonly name: string
    readonly taxId: string
    readonly addressText: string | null
    readonly email: string | null
}

export type InvoicePdfLine = {
    readonly description: string
    readonly quantity: number
    readonly unit: string | null
    readonly unitPriceMinor: number | null
    readonly amountMinor: number
    readonly currency: string
}

export type InvoicePdfDocument = {
    readonly number: string
    readonly status: string
    readonly currency: string
    readonly periodStart: string
    readonly periodEnd: string
    readonly issuedAt: string | null
    readonly dueAt: string | null
    readonly seller: InvoicePdfParty
    readonly buyer: InvoicePdfParty
    readonly lines: readonly InvoicePdfLine[]
    readonly subtotalMinor: number
    readonly taxMinor: number
    readonly taxRateBps: number
    readonly taxReverseCharge: boolean
    readonly totalMinor: number
    readonly amountPaidMinor: number
    readonly amountDueMinor: number
    readonly notes: string | null
}

const PAGE_LINES = 46
const MAX_TEXT = 96

/** Fold text to the printable Latin-1 subset a built-in PDF font can draw. */
function pdfText(value: string): string {
    let out = ''
    for (const ch of value) {
        const code = ch.codePointAt(0) ?? 63
        out += code >= 32 && code <= 255 && code !== 127 ? ch : '?'
    }
    return out
}

function escapePdfText(value: string): string {
    return pdfText(value)
        .replaceAll('\\', '\\\\')
        .replaceAll('(', '\\(')
        .replaceAll(')', '\\)')
}

function truncate(value: string, max = MAX_TEXT): string {
    const folded = pdfText(value)
    return folded.length <= max ? folded : `${folded.slice(0, max - 1)}…`
}

function money(amountMinor: number, currency: string): string {
    const exponent = currencyExponent(currency)
    return `${minorToDecimalString(amountMinor, exponent)} ${currency.toUpperCase()}`
}

function wrapText(value: string, width = MAX_TEXT): string[] {
    const out: string[] = []
    for (const paragraph of value.split('\n')) {
        let rest = pdfText(paragraph)
        if (rest === '') {
            out.push('')
            continue
        }
        while (rest.length > width) {
            const breakAt = rest.lastIndexOf(' ', width)
            const cut = breakAt > 0 ? breakAt : width
            out.push(rest.slice(0, cut).trimEnd())
            rest = rest.slice(cut).trimStart()
        }
        out.push(rest)
    }
    return out
}

type TextOp = {
    readonly text: string
    readonly size: number
    readonly bold: boolean
}

/** Lay the whole document out as text lines, then paginate by PAGE_LINES. */
function layout(doc: InvoicePdfDocument): TextOp[][] {
    const ops: TextOp[] = []
    const push = (text: string, size: number, bold = false): void => {
        for (const wrapped of wrapText(text)) {
            ops.push({ text: wrapped, size, bold })
        }
    }

    push(`INVOICE ${doc.number}`, 18, true)
    push(`Status: ${doc.status}`, 10)
    push('', 10)
    push('Seller', 12, true)
    push(doc.seller.name, 10)
    push(`Tax ID: ${doc.seller.taxId}`, 10)
    if (doc.seller.addressText !== null && doc.seller.addressText !== '') {
        push(doc.seller.addressText, 10)
    }
    if (doc.seller.email !== null && doc.seller.email !== '') {
        push(doc.seller.email, 10)
    }
    push('', 10)
    push('Buyer', 12, true)
    push(doc.buyer.name, 10)
    push(`Tax ID: ${doc.buyer.taxId}`, 10)
    if (doc.buyer.addressText !== null && doc.buyer.addressText !== '') {
        push(doc.buyer.addressText, 10)
    }
    if (doc.buyer.email !== null && doc.buyer.email !== '') {
        push(doc.buyer.email, 10)
    }
    push('', 10)
    push(`Period: ${doc.periodStart} to ${doc.periodEnd}`, 10)
    if (doc.issuedAt !== null) push(`Issued: ${doc.issuedAt}`, 10)
    if (doc.dueAt !== null) push(`Due: ${doc.dueAt}`, 10)
    push('', 10)
    push('Lines', 12, true)
    for (const line of doc.lines) {
        const quantity = `${String(line.quantity)}${line.unit === null ? '' : ` ${line.unit}`}`
        const unitPrice =
            line.unitPriceMinor === null
                ? ''
                : ` @ ${money(line.unitPriceMinor, line.currency)}`
        push(
            `${truncate(line.description, 52)} | ${quantity}${unitPrice} | ${money(line.amountMinor, line.currency)}`,
            10
        )
    }
    push('', 10)
    push(`Subtotal: ${money(doc.subtotalMinor, doc.currency)}`, 10)
    push(
        `Tax (${(doc.taxRateBps / 100).toFixed(2)}%${doc.taxReverseCharge ? ', reverse charge' : ''}): ${money(doc.taxMinor, doc.currency)}`,
        10
    )
    push(`Total: ${money(doc.totalMinor, doc.currency)}`, 12, true)
    push(`Paid: ${money(doc.amountPaidMinor, doc.currency)}`, 10)
    push(`Amount due: ${money(doc.amountDueMinor, doc.currency)}`, 10)
    if (doc.notes !== null && doc.notes !== '') {
        push('', 10)
        push(doc.notes, 10)
    }

    const pages: TextOp[][] = []
    for (let index = 0; index < ops.length; index += PAGE_LINES) {
        pages.push(ops.slice(index, index + PAGE_LINES))
    }
    return pages.length > 0 ? pages : [[]]
}

function contentStream(ops: readonly TextOp[]): string {
    const commands: string[] = []
    let y = 800
    for (const op of ops) {
        const font = op.bold ? 'F2' : 'F1'
        commands.push(
            `BT /${font} ${String(op.size)} Tf 56 ${String(y)} Td (${escapePdfText(op.text)}) Tj ET`
        )
        y -= op.size + 6
    }
    return commands.join('\n')
}

/** Render the document to real PDF bytes (Buffer, Latin-1 encoded). */
export function renderInvoicePdf(doc: InvoicePdfDocument): Buffer {
    const pages = layout(doc)

    // Object ids: 1 catalog, 2 pages, 3 font regular, 4 font bold, then per
    // page: page object + content object.
    const pageObjectIds = pages.map((_, index) => 5 + index * 2)
    const contentObjectIds = pages.map((_, index) => 6 + index * 2)

    const objects: string[] = []
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
    objects[2] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`
    objects[3] =
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
    objects[4] =
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
    pages.forEach((ops, index) => {
        const pageId = pageObjectIds[index] ?? 0
        const contentId = contentObjectIds[index] ?? 0
        objects[pageId] =
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
            `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${String(contentId)} 0 R >>`
        const stream = contentStream(ops)
        objects[contentId] =
            `<< /Length ${String(Buffer.byteLength(stream, 'latin1'))} >>\nstream\n${stream}\nendstream`
    })

    const parts: string[] = ['%PDF-1.4\n']
    const offsets: number[] = [0]
    let byteLength = Buffer.byteLength(parts[0] ?? '', 'latin1')
    for (let id = 1; id < objects.length; id += 1) {
        const body = objects[id]
        if (body === undefined) continue
        offsets[id] = byteLength
        const chunk = `${String(id)} 0 obj\n${body}\nendobj\n`
        parts.push(chunk)
        byteLength += Buffer.byteLength(chunk, 'latin1')
    }
    const xrefStart = byteLength
    const count = objects.length
    const xref: string[] = [
        'xref\n',
        `0 ${String(count)}\n`,
        '0000000000 65535 f \n',
    ]
    for (let id = 1; id < count; id += 1) {
        xref.push(`${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`)
    }
    xref.push(
        `trailer\n<< /Size ${String(count)} /Root 1 0 R >>\nstartxref\n${String(xrefStart)}\n%%EOF\n`
    )
    parts.push(...xref)
    return Buffer.from(parts.join(''), 'latin1')
}
