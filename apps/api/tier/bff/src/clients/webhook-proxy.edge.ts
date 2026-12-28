import type { NextFunction, Request, RequestHandler, Response } from 'express'

import { serviceOrigin } from './service-origin'

/**
 * Inbound webhooks belong to the FLEET, but the address an app is given is the public API
 * (the BFF). Without this proxy `/api/webhooks/github` reached the BFF and answered 404, so
 * GitHub's deliveries were accepted by GitHub and silently dropped — pushes, pull requests and
 * installation events never reached the service that handles them.
 *
 * The body is forwarded as the EXACT bytes that arrived: every provider signs the raw body, so
 * re-serialising the parsed JSON would invalidate the signature. Nothing is authenticated here:
 * the fleet verifies the provider's signature itself (fail closed).
 */
export function webhookProxyHandler(): RequestHandler {
    // Mounted on the bare gateway BEFORE any body parser: the proxy needs the raw bytes.
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.path.startsWith('/webhooks')) {
            next()
            return
        }
        if (req.method !== 'POST') {
            res.status(405).json({
                message: 'Webhooks are POSTed by the provider',
            })
            return
        }

        // One line per delivery, so "the provider did not send" and "we did not forward" are different facts.
        console.log(
            `[webhook-proxy] ${req.path} delivery=${String(req.headers['x-github-delivery'] ?? req.headers['x-gitlab-event-uuid'] ?? req.headers['x-gitea-delivery'] ?? req.headers['x-forgejo-delivery'] ?? req.headers['idempotency-key'] ?? '-')} event=${String(req.headers['x-github-event'] ?? req.headers['x-gitlab-event'] ?? req.headers['x-gitea-event'] ?? req.headers['x-forgejo-event'] ?? '-')} bytes=${req.headers['content-length'] ?? '?'}`
        )
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        req.on('end', () => {
            const body = Buffer.concat(chunks)
            // Mounted at the gateway root, so `req.path` still carries the `/webhooks` prefix.
            const suffix = req.path.replace(/^\/webhooks/, '')
            const target = `${serviceOrigin('fleet').replace(/\/+$/, '')}/webhooks${suffix}`
            const headers: Record<string, string> = {
                'content-type':
                    req.headers['content-type'] ?? 'application/json',
                'content-length': String(body.length),
            }
            // The provider's own headers are what the fleet verifies; copy the ones it reads.
            for (const name of [
                'x-github-event',
                'x-github-delivery',
                'x-hub-signature-256',
                'x-github-hook-installation-target-id',
                'x-gitlab-event',
                'x-gitlab-event-uuid',
                'idempotency-key',
                'x-gitlab-token',
                'x-gitlab-secret-token',
                'x-gitlab-instance',
                'x-gitlab-webhook-uuid',
                'x-gitea-event',
                'x-gitea-event-type',
                'x-gitea-delivery',
                'x-gitea-signature',
                'x-forgejo-event',
                'x-forgejo-delivery',
                'x-forgejo-signature',
                // Bitbucket Cloud's delivery headers: the signature is built from
                // `x-hub-signature` + `x-request-uuid`, and `x-event-key` names the event.
                'x-event-key',
                'x-hub-signature',
                'x-hook-uuid',
                'x-request-uuid',
                'user-agent',
            ]) {
                const value = req.headers[name]
                if (typeof value === 'string') headers[name] = value
            }

            void fetch(target, { method: 'POST', headers, body })
                .then(async (answer) => {
                    const text = await answer.text().catch(() => '')
                    res.status(answer.status)
                    res.setHeader(
                        'content-type',
                        answer.headers.get('content-type') ?? 'application/json'
                    )
                    res.send(text)
                })
                .catch((error: unknown) => {
                    res.status(502).json({
                        message: `The webhook could not reach the provider service: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    })
                })
        })
        req.on('error', () => {
            if (!res.headersSent)
                res.status(400).json({
                    message: 'The webhook body was not read',
                })
        })
    }
}
