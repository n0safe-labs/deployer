/**
 * Authoritative DNS for the domain journey (`JRN-005`, J3).
 *
 * The platform verifies a custom domain with `dns.resolveTxt`, so the test needs
 * a resolver it can write records into. No stock container offers that with a
 * control surface, and a public zone cannot be faked — hence ~150 lines.
 *
 *   bun playwright/support/dns-server.ts [--zone /tmp/e2e-zone.json] [--port 15353] [--control 15354]
 *
 * The zone is a JSON file read on every query (`{ "name": { "A": [...], "TXT": [...] } }`)
 * and rewritten over HTTP:
 *
 *   POST /zone  {"name":"app.e2e.test","type":"TXT","values":["deployer-verify=…"]}
 *   DELETE /zone/app.e2e.test
 *   GET  /health
 *
 * Point the platform's resolver at it. In this repo the only way is a compose
 * override on `svc-project` (`dns:` replaces Docker's embedded resolver, so the
 * override must also keep service-name resolution working) — see the J3 spec
 * header for the exact reason the stock stack cannot do it.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createSocket } from 'node:dgram'
import { createServer as createTcpServer, type Socket } from 'node:net'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

type Zone = Record<string, { A?: string[]; TXT?: string[] }>

const args = process.argv.slice(2)
const argValue = (name: string, fallback: string): string => {
    const index = args.indexOf(name)
    return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

const zonePath = argValue('--zone', '/tmp/deployer-e2e-zone.json')
const port = Number(argValue('--port', '15353'))
const controlPort = Number(argValue('--control', '15354'))

const readZone = (): Zone =>
    existsSync(zonePath) ? (JSON.parse(readFileSync(zonePath, 'utf8')) as Zone) : {}

const writeZone = (zone: Zone): void => {
    writeFileSync(zonePath, JSON.stringify(zone, null, 2))
}

/** DNS name → label encode. */
function encodeName(name: string): Buffer {
    const parts = name.replace(/\.$/, '').split('.').filter(Boolean)
    const chunks = parts.map((part) => {
        const bytes = Buffer.from(part, 'utf8')
        return Buffer.concat([Buffer.from([bytes.length]), bytes])
    })
    return Buffer.concat([...chunks, Buffer.from([0])])
}

/** Parse the QNAME at `offset`; supports the pointer-free case a resolver sends. */
function readQuestion(packet: Buffer): {
    name: string
    type: number
    end: number
} | null {
    const labels: string[] = []
    let offset = 12
    for (;;) {
        if (offset >= packet.length) return null
        const length = packet[offset]
        if (length === 0) {
            offset += 1
            break
        }
        labels.push(packet.subarray(offset + 1, offset + 1 + length).toString('utf8'))
        offset += 1 + length
    }
    if (offset + 4 > packet.length) return null
    return {
        name: labels.join('.').toLowerCase(),
        type: packet.readUInt16BE(offset),
        end: offset + 4,
    }
}

const TYPE_A = 1
const TYPE_TXT = 16
const CLASS_IN = 1

function answer(packet: Buffer): Buffer {
    const question = readQuestion(packet)
    if (question === null) return packet
    const zone = readZone()
    const entry = zone[question.name]
    const records =
        question.type === TYPE_A
            ? (entry?.A ?? [])
            : question.type === TYPE_TXT
              ? (entry?.TXT ?? [])
              : []

    // Header: copy the query id, set QR + AA, one question, N answers.
    // NXDOMAIN only when the NAME is absent; a name with no record of the asked
    // type is NOERROR/NODATA, which is what resolvers expect for "not yet
    // propagated" and what the verifier reads as "no TXT".
    const header = Buffer.alloc(12)
    packet.copy(header, 0, 0, 12)
    header.writeUInt16BE(entry === undefined ? 0x8403 : 0x8400, 2)
    header.writeUInt16BE(1, 4)
    header.writeUInt16BE(records.length, 6)
    header.writeUInt16BE(0, 8)
    header.writeUInt16BE(0, 10)

    const body: Buffer[] = [packet.subarray(12, question.end)]
    for (const value of records) {
        const rdata =
            question.type === TYPE_A
                ? Buffer.from(value.split('.').map(Number))
                : Buffer.concat([
                      Buffer.from([Buffer.from(value).length]),
                      Buffer.from(value),
                  ])
        const fixed = Buffer.alloc(10)
        // Name pointer to the question at offset 12.
        fixed.writeUInt16BE(0xc00c, 0)
        fixed.writeUInt16BE(question.type, 2)
        fixed.writeUInt16BE(CLASS_IN, 4)
        fixed.writeUInt32BE(0, 6)
        // RDLENGTH lives at 10, so write it after: 10 fixed bytes + 2.
        const ttlAndLength = Buffer.alloc(2)
        ttlAndLength.writeUInt16BE(rdata.length, 0)
        body.push(fixed, ttlAndLength, rdata)
    }
    return Buffer.concat([header, ...body])
}

const udp = createSocket('udp4')
udp.on('message', (message, remote) => {
    udp.send(answer(message), remote.port, remote.address)
})
udp.bind(port, '0.0.0.0')

const tcp = createTcpServer((socket: Socket) => {
    let buffered = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
        buffered = Buffer.concat([buffered, chunk])
        if (buffered.length < 2) return
        const length = buffered.readUInt16BE(0)
        if (buffered.length < 2 + length) return
        const query = buffered.subarray(2, 2 + length)
        const reply = answer(query)
        const framed = Buffer.alloc(2)
        framed.writeUInt16BE(reply.length, 0)
        socket.write(Buffer.concat([framed, reply]))
        buffered = buffered.subarray(2 + length)
    })
})
tcp.listen(port, '0.0.0.0')

const send = (response: ServerResponse, status: number, body: unknown): void => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
}

const control = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        if (request.method === 'GET' && request.url === '/health') {
            send(response, 200, { ok: true, zone: readZone() })
            return
        }
        if (request.method === 'POST' && request.url === '/zone') {
            const update = JSON.parse(raw) as {
                name: string
                type: 'A' | 'TXT'
                values: string[]
            }
            const zone = readZone()
            zone[update.name.toLowerCase()] = {
                ...zone[update.name.toLowerCase()],
                [update.type]: update.values,
            }
            writeZone(zone)
            send(response, 200, { ok: true, zone })
            return
        }
        if (request.method === 'DELETE' && request.url?.startsWith('/zone/')) {
            const name = decodeURIComponent(request.url.slice('/zone/'.length)).toLowerCase()
            const zone = readZone()
            delete zone[name]
            writeZone(zone)
            send(response, 200, { ok: true, zone })
            return
        }
        send(response, 404, { error: 'unknown route' })
    })
})
control.listen(controlPort, '0.0.0.0')

console.log(
    `dns-server: udp+tcp :${String(port)} zone=${zonePath} control=:${String(controlPort)}`
)
