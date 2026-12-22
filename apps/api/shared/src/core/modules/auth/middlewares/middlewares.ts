import * as express from 'express'

import type { NextFunction, Request, Response } from 'express'

/**
 * The JSON ceiling, in bytes: the same 10 MiB the gateway's `jsonBodyLimit` enforces (SEC-026).
 * Kept as a local number rather than imported from `server/bootstrap`, because this middleware is
 * loaded by the HTTP edge that bootstrap itself imports and the cycle would be evaluated too early.
 */
const JSON_BODY_MAX_BYTES = 10 * 1024 * 1024

/**
 * Factory that returns a Nest middleware which skips body parsing for the
 * configured basePath.
 */
export function SkipBodyParsingMiddleware(basePath = '/api/auth') {
    // Create the parsers once, outside the middleware function.
    //
    // Webhook deliveries are signed over the EXACT bytes GitHub sent, so the
    // parser keeps those bytes on the request before decoding them. Only
    // deliveries that carry a signature are retained: every other request
    // would pay for a second copy of its body.
    //
    // `limit` matches the documented ceiling: express.json's default is 100 kB, which rejected
    // ordinary group-apply payloads with a bare 413 before the 10 MiB header check applied.
    const jsonParser = express.json({
        limit: JSON_BODY_MAX_BYTES,
        verify: (req, _res, buf) => {
            if (
                req.headers['x-hub-signature-256'] !== undefined ||
                req.headers['x-hub-signature'] !== undefined ||
                // C06: Gitea/Forgejo instances sign with their own header and are
                // not required to also send the GitHub-shaped one.
                req.headers['x-gitea-signature'] !== undefined ||
                req.headers['x-forgejo-signature'] !== undefined ||
                // C09: ChatOps signatures are computed over the exact bytes —
                // Slack v0 HMAC over `v0:${ts}:${rawBody}`, Discord Ed25519
                // over `${timestamp}${rawBody}` with its replay window.
                req.headers['x-slack-signature'] !== undefined ||
                req.headers['x-signature-ed25519'] !== undefined ||
                req.headers['x-signature-timestamp'] !== undefined ||
                // B08: a Stripe webhook is signed over the exact bytes as well;
                // retaining them is what lets the billing route verify
                // `stripe-signature` before it trusts the parsed JSON.
                req.headers['stripe-signature'] !== undefined ||
                req.url?.startsWith('/inbound-webhooks/') ||
                req.headers['x-deployer-signature'] !== undefined ||
                req.headers['x-deployer-timestamp'] !== undefined
            ) {
                ;(req as express.Request & { rawBody?: Buffer }).rawBody = buf
            }
        },
    })
    const urlencodedParser = express.urlencoded({
        extended: true,
        limit: JSON_BODY_MAX_BYTES,
        // C09: Slack slash commands arrive urlencoded and are signed over the
        // exact bytes (`v0:${timestamp}:${rawBody}`).
        verify: (req, _res, buf) => {
            if (req.headers['x-slack-signature'] !== undefined) {
                ;(req as express.Request & { rawBody?: Buffer }).rawBody = buf
            }
        },
    })

    return (req: Request, res: Response, next: NextFunction): void => {
        // Check if this is a Better Auth route
        const requestPath = req.url || req.path || ''
        const isAuthRoute = requestPath.startsWith(basePath)

        // Skip body parsing for better-auth routes - they need raw body
        if (isAuthRoute) {
            next()
            return
        }

        // Parse JSON first
        jsonParser(req, res, (err) => {
            if (err) {
                next(err)
                return
            }

            // Then parse urlencoded
            urlencodedParser(req, res, (parseErr) => {
                if (parseErr) {
                    next(parseErr)
                    return
                }
                next()
            })
        })
    }
}
