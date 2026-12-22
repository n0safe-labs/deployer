import { readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

import { appContract } from './app-contract'

/**
 * The HTTP surface bff serves IS the contract it publishes — no more, no less.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * A contract is a promise; a `@Implement` is the only thing that keeps it. A procedure
 * in the contract with no controller answers `404` at runtime while the dashboard
 * type-checks against it. And a controller that is not imported by any module is not
 * served at all (this is exactly how the old BFF's inbox routes went missing), which is
 * why the second test reads the controllers from disk and compares them to the contract.
 *
 * This proves the route TABLE without a database or a boot. The e2e suite proves the
 * routes answer over a real socket; the two fail for different reasons.
 *
 * ── WHY THE EXTRA ROUTES ARE LISTED ─────────────────────────────────────────
 * The edge also serves the API document and its browser. They are named here so "not in
 * the contract" stays a decision instead of an accident.
 */
const NON_CONTRACT_ROUTES: readonly string[] = [
    // The spec itself (version 1 is the pinned document), and its browser.
    'GET /openapi.json',
    'GET /openapi/v1.json',
    'GET /reference',

    // ChatOps receivers. Provider-facing webhooks (Discord, Slack, Teams post here), verified by
    // each provider's own signature secret in the interpreter — not console procedures, so they
    // cannot live in the oRPC contract and carry no session cookie.
    'POST /chatops/webhooks/discord',
    'POST /chatops/webhooks/slack',
    'POST /chatops/webhooks/teams',

    // The setup wizard's backend (`modules/setup`). SERVICE-TO-SERVICE WIRE ROUTES, not part of the
    // dashboard contract: the orchestrator's wizard controller forwards the operator's wizard calls to
    // `SETUP_API_URL` (this process) with these exact paths, and the handover points `setup.<host>` at
    // `/setup/done`. They are public by design (the wizard runs before any account exists) and are
    // removed when the orchestrator/setup app takes the wizard over (docs/architecture/bff-migration.md,
    // phases 2 and 5).
    'GET /setup/state',
    'GET /setup/node-status',
    'POST /setup/probe/database',
    'POST /setup/trigger',
    'GET /setup/stream',
    'GET /setup/post-setup/hints',
    'POST /setup/post-setup/hints/dismiss',
    'GET /setup/post-setup/destination',
    'GET /setup/post-setup/verification',
    'GET /setup/post-setup/verification/stream',
    // The plain HTML "setup complete" page (not an oRPC procedure).
    'GET /setup/done',

    // The platform readiness gate. The DIAGNOSTIC `/health/platform` is the
    // `platform.health` procedure; `/ready` is the 503-until-green probe the
    // orchestrator and Compose dial, and deliberately has no contract (a probe
    // wants a status code, not a shape).
    'GET /health/platform/ready',

    // The public status probe (`/health/status`): liveness + build identity
    // only, implemented directly plus as a plain HTTP route for uptime
    // monitors, until the primary wires `platformStatusContract` into the
    // barrel — at which point it is a contracted route and this entry is inert.
    'GET /health/status',

    // Prometheus scrape. Plain text by design; authenticates as an API key or
    // session holding `analytics:read` and composes the same snapshot as the JSON
    // summary. A contract procedure would advertise a JSON shape a scraper cannot use.
    'GET /metrics',

    // B08: Stripe delivers webhooks to a fixed provider URL, not an oRPC
    // procedure. The route verifies `stripe-signature` over the retained raw
    // body and is idempotent on the provider event id, so it deliberately has
    // no contract shape a browser could call.
    'POST /billing/webhooks/stripe',
    // Generic inbound webhook receiver (H10 F5): endpoint id + shared secret authenticate
    // the exact raw request bytes; no browser session or oRPC contract procedure.
    'POST /inbound-webhooks/{}',
    // H08 heartbeat dead-man ping receiver: token in path is the credential.
    'GET /monitors/heartbeat/{}',
    'POST /monitors/heartbeat/{}',
]

const srcRoot = path.resolve(import.meta.dirname, '..')
const files = (readdirSync(srcRoot, { recursive: true }) as string[]).filter(
    (file) => file.endsWith('.controller.ts')
)

// `import.meta.glob` is Vite-only; Bun's test runtime does not transform it.
const controllers = (
    await Promise.all(files.map((file) => import(path.join(srcRoot, file))))
)
    .flatMap((module: Record<string, unknown>) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )
const served = collectControllerRoutes(controllers)
const contracted = collectContractRoutes(appContract)

const servedKeys = new Set(served.map(routeKey))
const contractedKeys = new Set(contracted.map(routeKey))

describe('the bff HTTP surface', () => {
    it('really walked both sides (the enumeration is not empty)', () => {
        expect(controllers.length).toBeGreaterThan(0)
        expect(contractedKeys.size).toBeGreaterThan(0)
    })

    it('serves every procedure the contract declares', () => {
        const missing = contracted
            .map(routeKey)
            .filter((key) => !servedKeys.has(key))

        expect(
            missing.sort(),
            'a contract procedure with no @Implement answers 404 at runtime'
        ).toEqual([])
    })

    it('serves nothing outside the contract except the listed pages', () => {
        const extra = served
            .map(routeKey)
            .filter(
                (key) =>
                    !contractedKeys.has(key) &&
                    !NON_CONTRACT_ROUTES.includes(key)
            )

        expect(
            extra.sort(),
            'a served route the contract does not declare: add it to the contract, or to NON_CONTRACT_ROUTES if it is a page'
        ).toEqual([])
    })
})
