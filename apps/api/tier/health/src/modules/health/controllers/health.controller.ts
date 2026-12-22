import { Controller, Logger } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Cause, Effect } from 'effect'

import { Actor } from '@n0safe-labs/effect-core'

import {
    handle,
    provideRequest,
    type RequestContextInput,
} from '@deployer/effect-orpc'
import { healthContract } from '@deployer/health-contracts'
import {
    accessPublic,
    accessRequired,
    defineResource,
    procedure,
} from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { DEPLOYER_VERSION } from '@deployer/shared/core/utils/deployer-version/deployer-version'

import { HealthService } from '../services/health.service'

/**
 * The build commit, when the build stamped one.
 *
 * Read per request from `DEPLOYER_BUILD_COMMIT ?? GIT_COMMIT`, trimmed;
 * empty becomes `null`. Never fabricated: an unstamped dev build answers
 * `null` rather than inventing a revision.
 */
export function readBuildCommit(
    env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
    const raw = env.DEPLOYER_BUILD_COMMIT ?? env.GIT_COMMIT ?? null
    if (raw === null) return null
    const trimmed = raw.trim()
    return trimmed === '' ? null : trimmed
}

/**
 * One pass through the Effect service, translated to the typed contract
 * boundary. `HealthCheckFailed` is the ONLY domain error: its kind
 * (`dependency_missing`) maps to the declared `FAILED_DEPENDENCY`, so the client sees it as a defined error.
 * A DOWN indicator is not an error — it is the report.
 */
function report(context: RequestContextInput) {
    return Effect.gen(function* () {
        const health = yield* HealthService
        return yield* health.report()
    }).pipe(
        // `handle` reads the correlation id, so the request provider wraps it.
        handle((cause, correlationId) => {
            new Logger('svc-health').error(
                `defect ${correlationId}`,
                Cause.pretty(cause)
            )
        }),
        // `check` is public: an anonymous caller acts as a named anonymous user.
        provideRequest(context, () =>
            Effect.succeed(Actor.user('anonymous', 'anonymous'))
        )
    )
}

/** The indicator detail names hosts and dependencies: operators and above, unlike the public liveness summary. */
const HEALTH_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

/**
 * The detailed report is platform state (`cluster:read`): it names the hosts and the dependencies they run, which is the
 * same read the cluster surface needs. `HEALTH_OPERATOR_ROLES` stays as the narrower interim gate.
 */
const Cluster = defineResource('cluster', { scope: 'platform' })

/**
 * The health service's oRPC surface.
 *
 * ── NO INJECTION, NO RUNTIME CALL ──────────────────────────────────────────
 * `.effect()` resolves `HealthService` from `effect/context`, which the shared
 * oRPC host fills from `EffectHost.contextFor()` — the context of THIS module.
 * This controller only maps the domain report to the shapes its contract declares.
 *
 * The requirements are not declared: `procedure(...).effect(...)` returns the `R`
 * of `report()`, so the module audit sees `HealthService | HealthRegistryRepository | UptimeSource`
 * without a single wiring line.
 */
@Controller()
export class HealthController {
    /**
     * Public liveness plus build identity — and nothing else.
     *
     * Runs a real pass so the answer is a fact, not a cached opinion, but
     * only the verdict crosses the boundary: no `indicators` (or `detail` /
     * `info` / `error` / `details` / `supervisors`), which name hosts and
     * dependencies and stay on the authenticated `detailed` surface.
     *
     * ── THE STANCE IS DECLARED HERE, NOT INHERITED ──────────────────────────
     * `publicAccess()` is the explicit opt-out: this is the endpoint a compose probe and the
     * web dev middleware call without a session, so an anonymous caller is allowed — and when
     * a session IS present, `context.auth` is it (the same actor a protected route would see),
     * rather than a silently empty one. `accessPublic(reason)` is the same stance as the boot
     * audit and the reviewed public-surface list read it.
     */
    @Implement(healthContract.check)
    check() {
        return procedure(healthContract.check)
            .use(publicAccess())
            .use(
                accessPublic(
                    'a compose probe and the web dev middleware call liveness without a session; the summary is not sensitive'
                )
            )
            .effect(function* ({ context }) {
                const { status, timestamp, service } = yield* report(context)

                return {
                    status,
                    service,
                    version: DEPLOYER_VERSION,
                    commit: readBuildCommit(),
                    timestamp,
                }
            })
    }

    /**
     * The detailed report — Terminus' own payload shape.
     *
     * `info`/`error`/`details` are passed through UNCHANGED, because that is what
     * a Terminus client and the Terminus UI already understand. `supervisors` stays
     * here: it is a BFF roll-up, not a fact this service owns (EFF-056).
     */
    @Implement(healthContract.detailed)
    detailed() {
        return procedure(healthContract.detailed)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .use(requirePlatformRole(HEALTH_OPERATOR_ROLES))
            .effect(function* ({ context }) {
                return { ...(yield* report(context)), supervisors: [] }
            })
    }
}
