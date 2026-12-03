import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { DeploymentRepositoryPort } from '../deployment.ports'

import {
    isInsideAutoSleepWindow,
    parseAutoSleepSchedule,
} from './auto-sleep-window'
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
 * `enabled: false` is the service/environment opting out. An optional schedule
 * turns the plain idle timer into a sleep window; an unreadable stored schedule
 * is dropped, so the preview keeps the idle timer rather than never sleeping.
 * `applyTo: 'all'` opts a stable environment into the same sweep; anything else
 * (including a pre-existing manifest) keeps the preview-only default.
 */
function autoSleepPolicy(manifest: unknown): {
    enabled: boolean
    idleSeconds: number | null
    schedule: ReturnType<typeof parseAutoSleepSchedule>
    applyTo: 'previews' | 'all'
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
        schedule: parseAutoSleepSchedule(policy?.schedule),
        applyTo: policy?.applyTo === 'all' ? 'all' : 'previews',
    }
}

function isSleeping(metadata: Record<string, unknown> | null): boolean {
    return (
        metadata !== null &&
        typeof metadata.previewSleep === 'object' &&
        metadata.previewSleep !== null
    )
}

/**
 * The deployment's own idle clock for a non-preview lane. Status writes reset
 * `updatedAt`, so the gateway records a real visit under
 * `metadata.autoSleepAccess.at`; a deployment nobody has visited yet falls back
 * to when it was created.
 */
function autoSleepAccessAt(
    metadata: Record<string, unknown> | null
): string | null {
    const access = metadata?.autoSleepAccess
    return isRecord(access) && typeof access.at === 'string' ? access.at : null
}

/** True when the policy says the candidate should be slept on this pass. */
function isIdlePastPolicy(input: {
    readonly policy: ReturnType<typeof autoSleepPolicy>
    readonly lastAccess: string
    readonly now: Date
    readonly defaultIdleSeconds: number
}): boolean {
    // Inside the sleep window the operator asked for the workload to be down;
    // the regular idle test is skipped. Outside it (or with no readable
    // schedule), only a workload idle for longer than its timeout is slept.
    if (isInsideAutoSleepWindow(input.policy.schedule, input.now)) return true
    const cutoff =
        input.now.getTime() -
        (input.policy.idleSeconds ?? input.defaultIdleSeconds) * 1000
    const last = Date.parse(input.lastAccess)
    return !Number.isFinite(last) || last <= cutoff
}

function sweepIntervalMs(): number {
    const parsed = Number(process.env.PREVIEW_SWEEP_INTERVAL_SECONDS ?? 60)
    return Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : 60_000
}

/**
 * Scales idle previews to zero, and — only when a sealed policy opts in with
 * `applyTo: 'all'` — the newest successful release of a stable environment.
 *
 * A preview's `lastAccessedAt` is written by the public gateway on every visit;
 * a preview that has never been visited falls back to its creation time. A
 * stable deployment has its own clock: the gateway writes
 * `metadata.autoSleepAccess.at` on every service-lane visit, and the sweeper
 * falls back to the deployment's creation time. `updatedAt` is deliberately not
 * used because status writes reset it. The sweep sleeps the deployment (stops
 * containers, keeps the image) and the gateway wakes it on the next request.
 *
 * A policy may also declare a local sleep window. Inside the window the workload
 * is slept on the next sweep regardless of its access clock (the window is the
 * operator explicitly asking for it to be down); outside the window the regular
 * `idleSeconds` timeout applies. `enabled: false` still wins over both.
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
            return Effect.forever(
                this.sweep()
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
                const now = new Date()
                let slept = 0

                const sleep = (
                    deploymentId: string,
                    label: string,
                    requester: string | null
                ) =>
                    Effect.gen(function* () {
                        // A webhook-created release has no triggering user. The
                        // sweeper is a platform actor, so it uses the platform
                        // operator role for the write check rather than being
                        // unable to sleep its own workloads.
                        const outcome = yield* previews
                            .sleep(
                                deploymentId,
                                requester ?? 'system:preview-idle-sweeper',
                                'operator'
                            )
                            .pipe(
                                Effect.map((result) => result.stopped),
                                Effect.catch((error) =>
                                    Effect.logWarning(
                                        `Deployment ${label} could not be slept: ${String(error)}`
                                    ).pipe(Effect.as(0))
                                )
                            )
                        slept += 1
                        yield* Effect.logInfo(
                            `Deployment ${label} scaled to zero (${String(outcome)} container${outcome === 1 ? '' : 's'})`
                        )
                    })

                for (const row of rows) {
                    const metadata = isRecord(row.deployment.metadata)
                        ? row.deployment.metadata
                        : null
                    if (isSleeping(metadata)) continue
                    const policy = autoSleepPolicy(
                        row.deployment.releaseManifest
                    )
                    if (!policy.enabled) continue
                    const lastAccess =
                        row.preview.metadata?.lastAccessedAt ??
                        row.preview.createdAt.toISOString()
                    if (
                        !isIdlePastPolicy({
                            policy,
                            lastAccess,
                            now,
                            defaultIdleSeconds,
                        })
                    ) {
                        continue
                    }
                    yield* sleep(
                        row.deployment.id,
                        row.preview.subdomain,
                        row.deployment.triggeredBy
                    )
                }

                // Stable environments are opt-in: only the newest successful
                // release per service/environment is a candidate, and only when
                // its sealed policy says `applyTo: 'all'`. Previews keep the
                // default behaviour above.
                const stable = yield* Effect.promise(() =>
                    repository.listLatestSuccessfulNonPreviewDeployments()
                )
                for (const deployment of stable) {
                    const metadata = isRecord(deployment.metadata)
                        ? deployment.metadata
                        : null
                    if (isSleeping(metadata)) continue
                    const policy = autoSleepPolicy(deployment.releaseManifest)
                    if (!policy.enabled || policy.applyTo !== 'all') continue
                    const lastAccess =
                        autoSleepAccessAt(metadata) ?? deployment.createdAt
                    if (
                        !isIdlePastPolicy({
                            policy,
                            lastAccess,
                            now,
                            defaultIdleSeconds,
                        })
                    ) {
                        continue
                    }
                    yield* sleep(
                        deployment.id,
                        `${deployment.serviceId}/${deployment.environment}`,
                        deployment.triggeredBy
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
