import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    setupStateSnapshotSchema,
    setupInitializeInputSchema,
    setupInitializeLocalResultSchema,
    setupStreamEventSchema,
    setupProbeDbInputSchema,
    setupProbeDbResultSchema,
    nodeConfigStatusSchema,
    listHintsResultSchema,
    dismissHintInputSchema,
    setupPostSetupDestinationSchema,
    setupPostSetupVerificationSchema,
} from '@deployer/contracts-entities'
import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import { setupPreflightReportSchema } from './preflight.schema'

const setupStateOps = standard.zod(setupStateSnapshotSchema, 'setupState')
const setupPreflightOps = standard.zod(
    setupPreflightReportSchema,
    'setupPreflight'
)
const setupNodeStatusOps = standard.zod(
    nodeConfigStatusSchema,
    'setupNodeStatus'
)
const setupProbeDbOps = standard.zod(setupProbeDbResultSchema, 'setupProbeDb')
const setupInitializeOps = standard.zod(
    setupInitializeLocalResultSchema,
    'setupInitialize'
)
const setupListHintsOps = standard.zod(listHintsResultSchema, 'setupListHints')
const setupDestinationOps = standard.zod(
    setupPostSetupDestinationSchema,
    'setupPostSetupDestination'
)
const setupVerificationOps = standard.zod(
    setupPostSetupVerificationSchema,
    'setupPostSetupVerification'
)

/**
 * Canonical setup-domain error set.
 *
 * Spreads the standard product-domain errors, then adds the gateway errors
 * the wizard controller throws when the remote mesh node misbehaves. The
 * data schema is `standardDomainErrorPayloadSchema` so every thrown error
 * arrives as a DEFINED (typed) error on the client — see
 * `standardErrorOptions` for the matching throw-side payload builder.
 */
function setupDomainErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        e()
            .code('BAD_GATEWAY')
            .message('Upstream mesh node request failed')
            .status(502)
            .data(standardDomainErrorPayloadSchema),
        e()
            .code('GATEWAY_TIMEOUT')
            .message('Upstream mesh node timed out')
            .status(504)
            .data(standardDomainErrorPayloadSchema),
        e()
            .code('INTERNAL_SERVER_ERROR')
            .message('Setup failed')
            .status(500)
            .data(standardDomainErrorPayloadSchema),
    ] as const
}

export const setupContract = oc
    .meta(openapi({ tags: ['Setup'], prefix: '/setup' }))
    .router({
        // ─── State ──────────────────────────────────────────────────────────────

        /** Current wizard state — called on mount */
        getState: setupStateOps
            .list()
            .path('/state')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.body(setupStateSnapshotSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        /** Persisted node config — is this node already configured? */
        getNodeStatus: setupNodeStatusOps
            .list()
            .path('/node-status')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.body(nodeConfigStatusSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        /**
         * The welcome screen's preflight list: Docker version, required ports,
         * WireGuard, RAM/disk and "already installed".
         *
         * Answered even on a configured node (the `already-installed` check is a
         * FAILED result there), because the operator opening a bookmarked setup
         * URL deserves the reason they cannot continue — not a bare 409.
         */
        getPreflight: setupPreflightOps
            .list()
            .path('/preflight')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.body(setupPreflightReportSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        // ─── Pre-flight probes ───────────────────────────────────────────────────

        /** Test a PostgreSQL URL before submitting (local flow, Step 2) */
        probeDatabase: setupProbeDbOps
            .create()
            .path('/probe/database')
            .input((b) => b.body(setupProbeDbInputSchema))
            .output((b) => b.body(setupProbeDbResultSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        /** Test a mesh URL before submitting (remote flow, Step 2) */

        // ─── Remote auth ─────────────────────────────────────────────────────────

        /**
         * Authenticate against a remote mesh node.
         * Returns an authToken (= join grant token) forwarded to `initialize`.
         */

        // ─── Trigger initialization (returns immediately) ────────────────────────

        /**
         * Start the initialization process in the background.
         *
         * `accepted` is always true on success: the choices were taken and the gate
         * opened. `delivered` reports whether the API had ALSO received them
         * synchronously — it is false whenever the API is not up yet, which is the
         * NORMAL case in `prod`/`dev-supervised` (the API is a swarm service this
         * very trigger causes setup to schedule). The handover delivers the retained
         * payload once the API answers, so `delivered: false` is not an error.
         *
         * Live progress can be consumed via `getInitializeStream`.
         */
        triggerInitialize: setupInitializeOps
            .create()
            .path('/trigger')
            .input((b) => b.body(setupInitializeInputSchema))
            .output((b) =>
                b.body(
                    z.object({ accepted: z.boolean(), delivered: z.boolean() })
                )
            )
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        // ─── Stream initialization events (SSE) ─────────────────────────────────

        /**
         * Subscribe to the initialization event stream.
         * Returns an AsyncIterable of SetupStreamEvent (SSE).
         *
         * Call this after `triggerInitialize` to receive live progress.
         * Replays past events for late subscribers (page reload / reconnection).
         */
        getInitializeStream: setupInitializeOps
            .list()
            .path('/stream')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.observable(setupStreamEventSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        // ─── Post-setup hints ─────────────────────────────────────────────────

        /** List pending post-setup hint IDs — shown to user after setup completes */
        listPostSetupHints: setupListHintsOps
            .list()
            .path('/post-setup/hints')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.body(listHintsResultSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        /** Dismiss a post-setup hint — marks it as completed in node_config */
        dismissPostSetupHint: setupListHintsOps
            .create()
            .path('/post-setup/hints/dismiss')
            .input((b) => b.body(dismissHintInputSchema))
            .output((b) => b.body(z.object({ ok: z.boolean() })))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        // ─── Where the operator goes next ──────────────────────────────────────

        /**
         * The destination for the wizard's final "continue to dashboard" click.
         *
         * ── WHY THE SERVER DECIDES, NOT THE BROWSER ────────────────────────────
         * The client used to derive this from `window.location`, which meant it
         * could only ever guess at deployment shape from its own hostname. That is
         * wrong the moment the shape is a CHOICE: with no dashboard selected there
         * is no web surface to send anyone to, and the honest destination is the
         * API's own console page (which offers to enable one). The process that
         * KNOWS whether a dashboard exists is the API — it owns the flag — so it
         * answers, and the wizard simply follows.
         *
         * `kind` is explicit rather than inferred from the URL so the client can
         * word the button truthfully ("Open the dashboard" vs "Finish") without
         * probing anything.
         */
        getPostSetupDestination: setupDestinationOps
            .list()
            .path('/post-setup/destination')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.body(setupPostSetupDestinationSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        /**
         * Do the API and the dashboard REALLY answer through the cluster ingress?
         *
         * The wizard calls this (and then dials the returned URLs from the browser)
         * before it lets the operator leave: the ingress is replaced at the very end
         * of setup, and "the stream said done" is not evidence that the new one
         * routes. Public, like the destination, because the wizard is pre-auth.
         */
        getPostSetupVerification: setupVerificationOps
            .list()
            .path('/post-setup/verification')
            .input((b) => b.body(z.object({}).optional()))
            .output((b) => b.body(setupPostSetupVerificationSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),

        /**
         * SSE sibling of `getPostSetupVerification` — same (empty) arguments.
         *
         * The wizard polls this every 2 s while the ingress is being replaced; the
         * stream re-evaluates server-side and pushes only when the verdict changes,
         * so an idle wizard holds one connection and renders nothing new.
         */
        getPostSetupVerificationStream: setupVerificationOps
            .list()
            .path('/post-setup/verification/stream')
            .input((b) => b.query(z.object({}).optional()))
            .output((b) => b.observable(setupPostSetupVerificationSchema))
            .errors((e) => setupDomainErrorContracts(e))
            .build(),
    })

// The SETUP APP's wizard surface. Separate from `setupContract` because it
// describes a different process: setup answers some reads locally (the API does
// not exist yet) and orchestrates work the API cannot report on. See the file.
export * from './app.contract'
export * from './preflight.schema'
