import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DeploymentRepositoryPort } from '../deployment.ports'

import {
    DeploymentPreviewService,
    type DeploymentPreviewRequirements,
} from './deployment-preview.service'

/** The platform default for how long a preview may sit unused. */
function defaultIdleTimeoutSeconds(): number {
    const parsed = Number(process.env.PREVIEW_IDLE_TIMEOUT_SECONDS ?? 900)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 900
}

/**
 * The sealed release's auto-sleep policy. A preview deployed before the policy
 * existed has no field: it keeps the platform default (enabled, default idle).
 * `enabled: false` is the service/environment opting out.
 */
function autoSleepPolicy(manifest: unknown): {
    enabled: boolean
    idleSeconds: number | null
} {
    const plan =
        isRecord(manifest) && isRecord(manifest.plan) ? manifest.plan : null
    const options =
        plan !== null && isRecord(plan.runtimeRunnerOptions)
            ? plan.runtimeRunnerOptions
            : null
    const policy =
        options !== null && isRecord(options.autoSleep)
            ? options.autoSleep
            : null
    const idleSeconds =
        typeof policy?.idleSeconds === 'number' &&
        Number.isFinite(policy.idleSeconds) &&
        policy.idleSeconds > 0
            ? Math.trunc(policy.idleSeconds)
            : null
    return {
        enabled: typeof policy?.enabled === 'boolean' ? policy.enabled : true,
        idleSeconds,
    }
}

function sweepIntervalMs(): number {
    const parsed = Number(process.env.PREVIEW_SWEEP_INTERVAL_SECONDS ?? 60)
    return Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : 60_000
}

/**
 * Scales idle previews to zero.
 *
 * A preview's `lastAccessedAt` is written by the public gateway on every visit;
 * a preview that has never been visited falls back to its creation time. The
 * sweep sleeps the deployment (stops containers, keeps the image) and the
 * gateway wakes it on the next request. Only previews are swept: a stable
 * production release is never put to sleep behind the operator's back.
 */
export type PreviewIdleSweeperRequirements =
    | DeploymentRepositoryPort
    | DeploymentPreviewService
    | DeploymentPreviewRequirements

export type PreviewIdleSweeperShape =
    ServiceLifecycleShape<PreviewIdleSweeperRequirements> & {
        /** One sweep. Returns the number of previews actually put to sleep. */
        readonly sweep: () => Effect.Effect<
            number,
            never,
            PreviewIdleSweeperRequirements
        >
    }

export class PreviewIdleSweeper extends Context.Service<
    PreviewIdleSweeper,
    PreviewIdleSweeperShape
>()('runtime/PreviewIdleSweeper') {
    static readonly live = class PreviewIdleSweeperImpl implements PreviewIdleSweeperShape {
        onStart(): Effect.Effect<void> {
            return Effect.void
        }

        onStop(): Effect.Effect<void> {
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, PreviewIdleSweeperRequirements> {
            const self = this
            return Effect.forever(
                self
                    .sweep()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Preview idle sweep failed: ${String(error)}`
                            )
                        )
                    )
                    .pipe(Effect.andThen(Effect.sleep(sweepIntervalMs())))
            )
        }

        sweep(): ReturnType<PreviewIdleSweeperShape['sweep']> {
            return Effect.gen(function* () {
                const repository = yield* DeploymentRepositoryPort
                const previews = yield* DeploymentPreviewService
                const rows = yield* Effect.promise(() =>
                    repository.listActivePreviewsWithDeployments()
                )
                const defaultIdleSeconds = defaultIdleTimeoutSeconds()
                let slept = 0
                for (const row of rows) {
                    const metadata = isRecord(row.deployment.metadata)
                        ? row.deployment.metadata
                        : null
                    if (
                        typeof metadata?.['previewSleep'] === 'object' &&
                        metadata['previewSleep'] !== null
                    ) {
                        continue
                    }
                    const policy = autoSleepPolicy(
                        row.deployment.releaseManifest
                    )
                    if (!policy.enabled) continue
                    const cutoff =
                        Date.now() -
                        (policy.idleSeconds ?? defaultIdleSeconds) * 1000
                    const lastAccess =
                        row.preview.metadata?.lastAccessedAt ??
                        row.preview.createdAt.toISOString()
                    const last = Date.parse(lastAccess)
                    if (Number.isFinite(last) && last > cutoff) continue
                    const requester = row.deployment.triggeredBy
                    if (requester === null) continue
                    const outcome = yield* previews
                        .sleep(row.deployment.id, requester, null)
                        .pipe(
                            Effect.map((result) => result.stopped),
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `Preview ${row.preview.subdomain} could not be slept: ${String(error)}`
                                ).pipe(Effect.as(0))
                            )
                        )
                    slept += 1
                    yield* Effect.logInfo(
                        `Preview ${row.preview.subdomain} scaled to zero (${String(outcome)} container${outcome === 1 ? '' : 's'})`
                    )
                }
                return slept
            })
        }
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
