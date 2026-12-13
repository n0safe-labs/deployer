import { createSocket } from 'node:dgram'
import { Resolver } from 'node:dns/promises'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DatabasePort } from '../../database/storage'

import { DomainVerificationService } from './domain-verification/domain-verification.service'

import type { Socket } from 'node:dgram'

/**
 * DNS e2e (NET-094): a scripted authoritative server answers one TXT record over
 * real UDP, and the verification service is pointed at it with a real resolver.
 *
 * This is the test the unit suite cannot be: the wire format, the name the
 * instructions tell the operator to create, and the name the verifier checks are
 * exercised together, so an instruction/verifier mismatch fails here.
 */

const TOKEN = 'deployer-verify-abc123-app.example.com'
const RECORD = `_deployer-verify.app.example.com`

type Question = { name: string; type: number; end: number }

function questionOf(message: Buffer): Question {
    let offset = 12
    const labels: string[] = []
    while (message[offset] !== 0) {
        const length = message[offset] ?? 0
        labels.push(message.toString('ascii', offset + 1, offset + 1 + length))
        offset += length + 1
    }
    offset += 1
    const type = message.readUInt16BE(offset)
    return { name: labels.join('.').toLowerCase(), type, end: offset + 4 }
}

/** A NOERROR answer with one TXT record when the question names RECORD, else NOERROR/0 answers. */
function answerFor(message: Buffer): Buffer {
    const question = questionOf(message)
    const answers = question.name === RECORD && question.type === 16 ? 1 : 0
    const header = Buffer.alloc(12)
    message.copy(header, 0, 0, 2) // id
    header.writeUInt16BE(0x8180, 2) // response, recursion available, NOERROR
    header.writeUInt16BE(1, 4) // QDCOUNT
    header.writeUInt16BE(answers, 6) // ANCOUNT
    const query = message.subarray(12, question.end)
    if (answers === 0) return Buffer.concat([header, query])

    const rdata = Buffer.from(TOKEN, 'ascii')
    const answer = Buffer.alloc(12)
    answer.writeUInt16BE(0xc00c, 0) // pointer to the question name
    answer.writeUInt16BE(16, 2) // TXT
    answer.writeUInt16BE(1, 4) // IN
    answer.writeUInt32BE(60, 6) // TTL
    answer.writeUInt16BE(rdata.length + 1, 10)
    return Buffer.concat([
        header,
        query,
        answer,
        Buffer.from([rdata.length]),
        rdata,
    ])
}

describe('DomainVerificationService DNS e2e', () => {
    let server: Socket
    let resolver: Resolver
    let port: number

    beforeEach(async () => {
        server = createSocket('udp4')
        server.on('message', (message, remote) => {
            const answer = answerFor(message)
            server.send(answer, remote.port, remote.address)
        })
        await new Promise<void>((resolve) => {
            server.bind(0, '127.0.0.1', () => {
                port = server.address().port
                resolve()
            })
        })
        resolver = new Resolver({ timeout: 1000, tries: 2 })
        resolver.setServers([`127.0.0.1:${String(port)}`])
    })

    afterEach(() => {
        server.close()
    })

    it('verifies the record the instructions told the operator to create', async () => {
        const row = {
            id: 'd1',
            projectId: 'p1',
            domain: 'app.example.com',
            verificationStatus: 'pending' as const,
            verificationToken: TOKEN,
            verifiedAt: null,
            metadata: {},
        }
        const repository = {
            findById: () => Effect.succeed(row),
            update: (_id: string, data: Record<string, unknown>) =>
                Effect.succeed({ ...row, ...data }),
        }

        const service = new DomainVerificationService.live(
            repository as never,
            {} as never,
            (name) => resolver.resolveTxt(name)
        )

        const instructions = service.getVerificationInstructions(
            row.domain,
            TOKEN
        )
        expect(instructions.recordName).toBe(RECORD)

        const result = await Effect.runPromise(
            Effect.provideService(
                service.verifyProjectDomain('p1', 'd1'),
                DatabasePort,
                {} as never
            )
        )

        expect(result).toMatchObject({ success: true, status: 'verified' })
    })
})
