import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'

import {
    dnsRcode,
    encodeDnsAnswer,
    encodeDnsQuery,
    parseDnsQuestion,
} from './mesh-dns-wire'

const rcodeOf = (message: Buffer) => message.readUInt16BE(2) & 0x000f
const answerCount = (message: Buffer) => message.readUInt16BE(6)

/** The A records at the end of a response this stub builds: pointer, type, class, ttl, length, 4 bytes. */
const addressesOf = (message: Buffer, count: number): string[] =>
    Array.from({ length: count }, (_, index) => {
        const offset = message.length - (count - index) * 16
        return [12, 13, 14, 15]
            .map((byte) => message.readUInt8(offset + byte))
            .join('.')
    })

describe('mesh DNS wire', () => {
    it('reads the name, type and id of a query and echoes them in the answer', () => {
        const query = encodeDnsQuery('Edge.Mesh.', 42)

        expect(parseDnsQuestion(query)).toMatchObject({
            id: 42,
            name: 'edge.mesh',
            type: 1,
        })
        const answer = encodeDnsAnswer(query, ['10.88.0.2'], dnsRcode.noerror)
        expect(answer).not.toBeNull()
        expect(answerCount(answer as Buffer)).toBe(1)
        expect(rcodeOf(answer as Buffer)).toBe(dnsRcode.noerror)
        expect(addressesOf(answer as Buffer, 1)).toEqual(['10.88.0.2'])
    })

    it('answers NXDOMAIN with no records', () => {
        const answer = encodeDnsAnswer(
            encodeDnsQuery('missing.mesh', 7),
            [],
            dnsRcode.nxdomain
        ) as Buffer

        expect(rcodeOf(answer)).toBe(dnsRcode.nxdomain)
        expect(answerCount(answer)).toBe(0)
    })

    it('ignores a message that is not one answerable question', () => {
        expect(parseDnsQuestion(Buffer.alloc(4))).toBeNull()
    })
})
