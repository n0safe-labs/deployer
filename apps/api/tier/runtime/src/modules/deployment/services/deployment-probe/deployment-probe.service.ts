import { Context, Effect } from 'effect'

import type { DeploymentHealthProbe } from '@deployer/runtime-contracts/modules/deployment/crud'
import { EgressService } from '@deployer/shared/core/modules/egress/egress.service'
import { attempt } from '@deployer/shared/core/utils/effects'

import { RuntimeNotFound } from '../../../../core/runtime.errors'
import { DeploymentProbePort } from '../../ports/deployment.ports'

/** `36 §4.5`: a probe answers in five seconds or it did not answer. */
const PROBE_TIMEOUT_MS = 5_000

export type DeploymentProbeShape = {
    /**
     * Re-probe the deployment's recorded `healthCheckUrl`, store the observation, and
     * answer it. Never throws for a failed probe: an outage is evidence, not a defect.
     */
    readonly probe: (
        deploymentId: string
    ) => Effect.Effect<
        DeploymentHealthProbe,
        unknown,
        DeploymentProbePort | EgressService
    >
}

/**
 * The server-side health probe (`36 §4.5`, C4).
 *
 * ── WHY THE EGRESS POLICY AND NOT `fetch` ───────────────────────────────────
 * `healthCheckUrl` is user-influenced, so a plain `fetch` here is an internal port
 * scanner. `EgressService.external` resolves once, connects to the resolved address,
 * re-checks every redirect hop, caps the body and enforces the timeout — and it
 * refuses loopback, link-local and cloud-metadata targets. The refusal is returned as
 * a CATEGORY, so the caller learns "the policy would not reach it" without learning
 * which internal address the name resolved to.
 *
 * ── WHY THE LAST RESULT IS STORED ───────────────────────────────────────────
 * The release record shows evidence after the fact. Without a stored observation the
 * checklist can only say "recorded, not re-run"; with it, the strip can say what the
 * URL answered and when, and `incident.verify` still does the live check.
 */
export class DeploymentProbeService extends Context.Service<
    DeploymentProbeService,
    DeploymentProbeShape
>()('runtime/DeploymentProbeService') {
    static readonly live = class DeploymentProbeServiceImpl implements DeploymentProbeShape {
        probe(deploymentId: string): ReturnType<DeploymentProbeShape['probe']> {
            return Effect.gen(function* () {
                const rows = yield* DeploymentProbePort
                const deployment = yield* attempt(() =>
                    rows.findById(deploymentId)
                )
                if (deployment === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Deployment with id '${deploymentId}' not found`,
                    })
                }

                const checkedAt = new Date().toISOString()
                const url = deployment.healthCheckUrl?.trim() ?? ''

                const record = (
                    probe: DeploymentHealthProbe
                ): Effect.Effect<DeploymentHealthProbe, unknown> =>
                    attempt(() =>
                        rows.recordHealthProbe(deploymentId, probe)
                    ).pipe(Effect.as(probe))

                if (url === '') {
                    return yield* record({
                        url: null,
                        ok: false,
                        statusCode: null,
                        checkedAt,
                        error: 'No health check URL is recorded for this deployment.',
                        refused: false,
                    })
                }

                const egress = yield* EgressService
                const answer = yield* Effect.matchEffect(
                    egress.external(
                        { url, method: 'GET' },
                        { timeoutMs: PROBE_TIMEOUT_MS }
                    ),
                    {
                        onFailure: (error) =>
                            Effect.succeed<DeploymentHealthProbe>({
                                url,
                                ok: false,
                                statusCode: null,
                                checkedAt,
                                error: error.reason,
                                refused: error.failure === 'denied',
                            }),
                        onSuccess: (response) => {
                            const ok =
                                response.status >= 200 && response.status < 300
                            return Effect.succeed<DeploymentHealthProbe>({
                                url,
                                ok,
                                statusCode: response.status,
                                checkedAt,
                                error: ok
                                    ? null
                                    : `HTTP ${String(response.status)}`,
                                refused: false,
                            })
                        },
                    }
                )

                return yield* record(answer)
            })
        }
    }
}
