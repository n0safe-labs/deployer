import { Buffer } from 'node:buffer'

/**
 * A DNS message, as much of one as a mesh stub needs.
 *
 * One question, A/IN answers, no EDNS, no compression in the question. Anything else is answered NOTIMP or ignored,
 * because a stub that claims to parse records it does not is worse than one that says it does not.
 */

const HEADER_BYTES = 12
const TYPE_A = 1
const CLASS_IN = 1
const TTL_SECONDS = 30
/** Query/response, authoritative. RD is copied from the query; RA stays off: this resolver recurses for nobody. */
const RESPONSE_FLAGS = 0x8400
const RCODE_NOERROR = 0
const RCODE_NXDOMAIN = 3
const RCODE_NOTIMP = 4
const RCODE_REFUSED = 5

export type DnsQuestion = {
    readonly id: number
    readonly name: string
    readonly type: number
    readonly flags: number
    /** Offset just past the question: the bytes an answer echoes. */
    readonly end: number
}

/** The first question of a query, or null when the message is not one this stub can answer. */
export function parseDnsQuestion(message: Uint8Array): DnsQuestion | null {
    if (message.length < HEADER_BYTES + 5) return null
    const view = Buffer.from(
        message.buffer,
        message.byteOffset,
        message.byteLength
    )
    if (view.readUInt16BE(4) !== 1) return null

    const labels: string[] = []
    let offset = HEADER_BYTES
    for (;;) {
        const length = view[offset]
        if (length === undefined) return null
        if (length === 0) {
            offset += 1
            break
        }
        // A pointer inside a question is legal DNS we do not need: refuse rather than read the wrong name.
        if ((length & 0xc0) !== 0) return null
        offset += 1
        if (offset + length > view.length) return null
        labels.push(view.subarray(offset, offset + length).toString('latin1'))
        offset += length
    }
    if (offset + 4 > view.length) return null

    return {
        id: view.readUInt16BE(0),
        flags: view.readUInt16BE(2),
        name: labels.join('.').toLowerCase(),
        type: view.readUInt16BE(offset),
        end: offset + 4,
    }
}

/** A query for one A record: what a spec (or a `dig` on a node) sends to the stub. */
export function encodeDnsQuery(name: string, id = 1): Buffer {
    const labels = name
        .toLowerCase()
        .replace(/\.+$/, '')
        .split('.')
        .filter((label) => label.length > 0)
    const question = Buffer.alloc(HEADER_BYTES + name.length + 6)
    question.writeUInt16BE(id, 0)
    question.writeUInt16BE(0x0100, 2) // RD
    question.writeUInt16BE(1, 4) // QDCOUNT
    let offset = HEADER_BYTES
    for (const label of labels) {
        question.writeUInt8(label.length, offset)
        offset += 1
        question.write(label, offset, 'latin1')
        offset += label.length
    }
    question.writeUInt8(0, offset)
    offset += 1
    question.writeUInt16BE(TYPE_A, offset)
    offset += 2
    question.writeUInt16BE(CLASS_IN, offset)
    offset += 2
    return question.subarray(0, offset)
}

/** The answer to one question: A records, NXDOMAIN, REFUSED, or NOTIMP for a type this stub does not serve. */
export function encodeDnsAnswer(
    query: Uint8Array,
    addresses: readonly string[],
    rcode: number
): Buffer | null {
    const question = parseDnsQuestion(query)
    if (question === null) return null
    const answers = rcode === RCODE_NOERROR ? addresses : []
    const header = Buffer.alloc(HEADER_BYTES)
    header.writeUInt16BE(question.id, 0)
    header.writeUInt16BE(
        RESPONSE_FLAGS | (question.flags & 0x0100) | rcode,
        2
    )
    header.writeUInt16BE(1, 4) // QDCOUNT
    header.writeUInt16BE(answers.length, 6) // ANCOUNT

    const records = answers.map((address) => {
        const record = Buffer.alloc(16)
        record.writeUInt16BE(0xc00c, 0) // the question's own name
        record.writeUInt16BE(TYPE_A, 2)
        record.writeUInt16BE(CLASS_IN, 4)
        record.writeUInt32BE(TTL_SECONDS, 6)
        record.writeUInt16BE(4, 10)
        address.split('.').forEach((octet, index) => {
            record.writeUInt8(Number(octet), 12 + index)
        })
        return record
    })

    return Buffer.concat([
        header,
        Buffer.from(query.subarray(HEADER_BYTES, question.end)),
        ...records,
    ])
}

export const dnsRcode = {
    noerror: RCODE_NOERROR,
    nxdomain: RCODE_NXDOMAIN,
    notimp: RCODE_NOTIMP,
    refused: RCODE_REFUSED,
} as const

/** The A type this stub serves; anything else gets NOTIMP. */
export const DNS_TYPE_A = TYPE_A
