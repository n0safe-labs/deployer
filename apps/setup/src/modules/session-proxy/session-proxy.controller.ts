import * as http from 'node:http'

import { All, Controller, Inject, Logger, Req, Res } from '@nestjs/common'

import { EnvService } from '@/config/env/env.module'

import type { Request, Response } from 'express'

/**
 * The setup UI's ONLY server surface: a byte-for-byte proxy to the orchestrator.
 *
 * ── WHY A PREFIX PROXY AND NOT A PROCEDURE PER ROUTE ────────────────────────
 * The wizard's own contract (`/setup/*`) is now implemented by the orchestrator.
 * Setup keeps the page and the assets, so every call the page makes has to reach
 * the process that owns the answer. Matching the whole prefix — rather than a
 * hand-written list — is what keeps the UI working unchanged as the contract
 * grows, and it avoids a second, drifting copy of the procedure list.
 *
 * ── WHY THE RESPONSE IS PIPED, NOT BUFFERED ────────────────────────────────
 * `/setup/stream` is server-sent events and stays open for the whole
 * provisioning run. Buffering or re-encoding it would break the timeline the
 * operator is watching, so the upstream response is written through as it
 * arrives, headers included (SSE needs `text/event-stream` and no content
 * length).
 *
 * ── WHY `ORCHESTRATOR_URL` IS REQUIRED ─────────────────────────────────────
 * The work this used to do in-process (gate, phase, cluster, handover) has
 * moved; there is no honest local fallback. An unset key answers 503 naming it,
 * which is a configuration error the operator can fix — not a fake success.
 */
@Controller('setup')
export class SessionProxyController {
    private readonly logger = new Logger(SessionProxyController.name)

    constructor(@Inject(EnvService) private readonly env: EnvService) {}

    @All('*path')
    forward(@Req() req: Request, @Res() res: Response): void {
        const target = this.env.get('ORCHESTRATOR_URL')
        if (target === undefined || target.length === 0) {
            res.status(503).json({
                message:
                    'ORCHESTRATOR_URL is not configured — the setup UI has no wizard server to reach',
            })
            return
        }

        const url = new URL(
            target.replace(/\/+$/, '') + req.originalUrl
        )

        const headers: Record<string, string | string[] | undefined> = {
            ...req.headers,
        }
        // The upstream must see ITS OWN host: the orchestrator's routers and any
        // absolute URL it builds are keyed off the inbound Host header.
        headers.host = url.host
        // A re-serialized body has a different length than the parsed one; the
        // stale value would truncate or hang the upstream read.
        delete headers['content-length']
        delete headers['transfer-encoding']

        const upstream = http.request(
            {
                hostname: url.hostname,
                port: url.port,
                path: `${url.pathname}${url.search}`,
                method: req.method,
                headers,
            },
            (upstreamRes) => {
                // `writeHead` with the raw header array preserves EVERY
                // `Set-Cookie` and the exact SSE framing, which an object merge
                // would collapse or rewrite.
                const raw: string[] = []
                for (const [name, value] of Object.entries(
                    upstreamRes.headers
                )) {
                    if (value === undefined) continue
                    for (const entry of Array.isArray(value)
                        ? value
                        : [value]) {
                        raw.push(name, entry)
                    }
                }
                res.writeHead(upstreamRes.statusCode ?? 502, raw)
                upstreamRes.pipe(res)
            }
        )

        upstream.on('error', (error: Error) => {
            this.logger.warn(
                `Orchestrator unreachable for ${req.originalUrl}: ${error.message}`
            )
            if (res.headersSent) {
                res.end()
                return
            }
            res.status(503).json({
                message: `The setup server is not reachable yet (${url.host}) — check ORCHESTRATOR_URL`,
            })
        })

        // Express has already consumed a JSON body by the time this runs, so it
        // is re-sent from `req.body`. Anything else (including every GET/SSE) is
        // streamed through untouched.
        const body: unknown = req.body
        if (
            typeof body === 'object' &&
            body !== null &&
            Object.keys(body).length > 0
        ) {
            upstream.write(JSON.stringify(body))
            upstream.end()
            return
        }

        req.pipe(upstream)
    }
}
