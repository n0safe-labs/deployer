/**
 * Webhook sink for the notification half of J4 and the provider half of J2.
 *
 * A real HTTP endpoint that records every delivery it receives (headers +
 * raw body) so a spec can assert "the platform sent exactly one signed
 * payload". Deliberately not a mock: the platform's dispatcher performs a real
 * request and gets a real 2xx.
 *
 *   bun playwright/support/webhook-sink.ts [--port 9099]
 *
 *   GET    /deliveries        -> [{ method, path, headers, body, receivedAt }]
 *   DELETE /deliveries        -> clear
 *   POST   /webhook/:name     -> 200 + record (also accepts any other path)
 *   GET    /health            -> { ok: true }
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

interface Delivery {
    method: string
    path: string
    headers: Record<string, string | string[] | undefined>
    body: string
    receivedAt: string
}

const args = process.argv.slice(2)
const portIndex = args.indexOf('--port')
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 9099

const deliveries: Delivery[] = []

const server = createServer(
    (request: IncomingMessage, response: ServerResponse) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8')
            const json = (status: number, payload: unknown): void => {
                response.writeHead(status, { 'content-type': 'application/json' })
                response.end(JSON.stringify(payload))
            }

            if (request.method === 'GET' && request.url === '/health') {
                json(200, { ok: true, deliveries: deliveries.length })
                return
            }
            if (request.method === 'GET' && request.url === '/deliveries') {
                json(200, deliveries)
                return
            }
            if (request.method === 'DELETE' && request.url === '/deliveries') {
                deliveries.length = 0
                json(200, { ok: true })
                return
            }

            deliveries.push({
                method: request.method ?? 'GET',
                path: request.url ?? '/',
                headers: request.headers,
                body,
                receivedAt: new Date().toISOString(),
            })
            json(200, { ok: true })
        })
    }
)

server.listen(port, '0.0.0.0', () => {
    console.log(`webhook-sink: listening on :${String(port)}`)
})
