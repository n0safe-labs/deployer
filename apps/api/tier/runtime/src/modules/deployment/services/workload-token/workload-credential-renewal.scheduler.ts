import { join } from 'node:path'

import { Context, Duration, Effect, Result, Schedule } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import {
    WorkloadCredentialLifecycleRepository,
    type WorkloadCredentialLifecycleRepositoryShape,
} from './workload-credential-lifecycle.repository'
import {
    WorkloadCredentialLifecycleService,
    type WorkloadCredentialLifecycleServiceShape,
} from './workload-credential-lifecycle.service'
import {
    WorkloadTokenFileService,
    workloadTokenHostDirectory,
} from './workload-token-file.service'

export const WORKLOAD_CREDENTIAL_RENEWAL_ACTOR =
    'system:workload-credential-renewal'
export const WORKLOAD_CREDENTIAL_RENEWAL_REASON = 'scheduled_renewal'
export const WORKLOAD_CREDENTIAL_RENEWAL_DEFAULT_INTERVAL_MS = 900_000
export const WORKLOAD_CREDENTIAL_RENEWAL_DEFAULT_LEAD_MS = 86_400_000
export const WORKLOAD_CREDENTIAL_RENEWAL_DEFAULT_LIMIT = 50

const DEFAULT_RUNTIME_TOKEN_DIR = '/var/lib/deployer/runtime-tokens'
const MAX_OWNER_ID = 2_147_483_647

export type WorkloadCredentialRenewalConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly leadMs: number
    readonly baseDir: string
    readonly tokenFileUid: number | null
    readonly tokenFileGid: number | null
}

const trimmed = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const valueTrimmed = value.trim()
    return valueTrimmed.length > 0 ? valueTrimmed : undefined
}

const positiveInt = (value: string | undefined, fallback: number): number => {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const nonNegativeInt = (
    value: string | undefined,
    fallback: number
): number => {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback
}

const optionalOwner = (value: string | undefined): number | null => {
    const raw = trimmed(value)
    if (raw === undefined || !/^\d+$/.test(raw)) return null
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed <= MAX_OWNER_ID
        ? parsed
        : null
}

/** Resolve scheduler env config; invalid values fall back safely. */
export function resolveWorkloadCredentialRenewalConfig(
     
    env: Readonly<Record<string, string | undefined>> = process.env
): WorkloadCredentialRenewalConfig {
    const configuredTokenDir = trimmed(env.DEPLOYER_RUNTIME_TOKEN_DIR)
    const workspaceDir = trimmed(env.WORKSPACE_DIR)
    const baseDir =
        configuredTokenDir ??
        (workspaceDir === undefined
            ? DEFAULT_RUNTIME_TOKEN_DIR
            : join(workspaceDir, 'runtime-tokens'))
    const enabledRaw = trimmed(env.WORKLOAD_CREDENTIAL_RENEWAL_ENABLED)
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.WORKLOAD_CREDENTIAL_RENEWAL_INTERVAL_MS,
            WORKLOAD_CREDENTIAL_RENEWAL_DEFAULT_INTERVAL_MS
        ),
        leadMs: nonNegativeInt(
            env.WORKLOAD_CREDENTIAL_RENEWAL_LEAD_MS,
            WORKLOAD_CREDENTIAL_RENEWAL_DEFAULT_LEAD_MS
        ),
        baseDir,
        tokenFileUid: optionalOwner(env.NODE_AGENT_SOCKET_UID),
        tokenFileGid: optionalOwner(env.NODE_AGENT_SOCKET_GID),
    }
}

function failureReason(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) return cause.message
    if (typeof cause === 'object' && cause !== null) {
        if (
            'reason' in cause &&
            typeof cause.reason === 'string' &&
            cause.reason.length > 0
        ) {
            return cause.reason
        }
        if (
            'publicMessage' in cause &&
            typeof cause.publicMessage === 'function'
        ) {
            try {
                const publicMessage = cause.publicMessage as (
                    this: unknown
                ) => unknown
                const message: unknown = publicMessage.call(cause)
                if (typeof message === 'string' && message.length > 0) {
                    return message
                }
            } catch {
                // Fall through to the generic sentence below.
            }
        }
    }
    return typeof cause === 'string' && cause.length > 0
        ? cause
        : 'the renewal failed'
}

export type WorkloadCredentialRenewalFailure = {
    readonly credentialId: string
    readonly reason: string
}

export type WorkloadCredentialRenewalTickResult = {
    readonly nowMs: number
    readonly due: number
    readonly renewed: number
    readonly failures: readonly WorkloadCredentialRenewalFailure[]
}

export type WorkloadCredentialRenewalSchedulerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => number
    readonly repository?: Pick<
        WorkloadCredentialLifecycleRepositoryShape,
        'listDueForRenewal'
    >
    readonly createLifecycle?: (
        host: Pick<EffectHostShape, 'run'>
    ) => Pick<WorkloadCredentialLifecycleServiceShape, 'renewCredential'>
    readonly createTokenFile?: (
        path: string
    ) => Pick<WorkloadTokenFileService, 'write'>
    readonly limit?: number
}

export type WorkloadCredentialRenewalSchedulerShape = {
    readonly config: WorkloadCredentialRenewalConfig
    readonly tick: (input?: {
        readonly nowMs?: number
    }) => Effect.Effect<WorkloadCredentialRenewalTickResult, never, EffectHost>
    readonly run: () => Effect.Effect<void, never, EffectHost>
}

/**
 * Periodic renewal of active workload credentials approaching expiry.
 *
 * A tick asks the lifecycle repository for active credentials expiring inside
 * the lead window, renews each through the existing lifecycle service (which
 * persists the new hash/claims and records the `renewed` audit event), then
 * rewrites that deployment's token file preserving the previous token for the
 * <=72h rotation overlap. Failures are logged per credential; one typed
 * failure never stops the remaining credentials or the host loop.
 */
export class WorkloadCredentialRenewalScheduler extends Context.Service<
    WorkloadCredentialRenewalScheduler,
    WorkloadCredentialRenewalSchedulerShape
>()('runtime/WorkloadCredentialRenewalScheduler') {
    static readonly live = class WorkloadCredentialRenewalSchedulerImpl implements WorkloadCredentialRenewalSchedulerShape {
        readonly config: WorkloadCredentialRenewalConfig
        private readonly now: () => number
        private readonly repository: Pick<
            WorkloadCredentialLifecycleRepositoryShape,
            'listDueForRenewal'
        >
        private readonly createLifecycle: (
            host: Pick<EffectHostShape, 'run'>
        ) => Pick<WorkloadCredentialLifecycleServiceShape, 'renewCredential'>
        private readonly createTokenFile: (
            path: string
        ) => Pick<WorkloadTokenFileService, 'write'>
        private readonly limit: number

        constructor(options: WorkloadCredentialRenewalSchedulerOptions = {}) {
            this.config = resolveWorkloadCredentialRenewalConfig(options.env)
            this.now = options.now ?? (() => Date.now())
            this.repository =
                options.repository ??
                new WorkloadCredentialLifecycleRepository()
            this.createLifecycle =
                options.createLifecycle ??
                ((host) => new WorkloadCredentialLifecycleService({ host }))
            this.createTokenFile =
                options.createTokenFile ??
                ((path) => new WorkloadTokenFileService({ path }))
            this.limit =
                options.limit ?? WORKLOAD_CREDENTIAL_RENEWAL_DEFAULT_LIMIT
        }

        tick(input?: {
            readonly nowMs?: number
        }): ReturnType<WorkloadCredentialRenewalSchedulerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const host = yield* EffectHost
                const nowMs = input?.nowMs ?? this.now()
                const dueOutcome = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await host.run(
                            this.repository.listDueForRenewal({
                                nowMs,
                                leadMs: this.config.leadMs,
                                limit: this.limit,
                            })
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) => cause,
                }).pipe(Effect.result)
                if (Result.isFailure(dueOutcome)) {
                    yield* Effect.logWarning(
                        `workload credential renewal due list failed: ${failureReason(dueOutcome.failure)}`
                    )
                    return {
                        nowMs,
                        due: 0,
                        renewed: 0,
                        failures: [],
                    }
                }

                const due = dueOutcome.success
                let renewed = 0
                const failures: WorkloadCredentialRenewalFailure[] = []
                for (const credential of due) {
                    const outcome = yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const lifecycle = this.createLifecycle(host)
                            const renewedCredential =
                                await lifecycle.renewCredential({
                                    credentialId: credential.credentialId,
                                    actor: WORKLOAD_CREDENTIAL_RENEWAL_ACTOR,
                                    reason: WORKLOAD_CREDENTIAL_RENEWAL_REASON,
                                    auditRequestId: `workload-credential-renewal:${credential.credentialId}:${String(nowMs)}`,
                                })
                            const tokenDir = workloadTokenHostDirectory({
                                baseDir: this.config.baseDir,
                                deploymentId:
                                    renewedCredential.credential.deploymentId,
                                serviceId:
                                    renewedCredential.credential.serviceId,
                            })
                            const tokenFile = this.createTokenFile(
                                join(tokenDir, 'token')
                            )
                            await tokenFile.write({
                                token: renewedCredential.token,
                                generation:
                                    renewedCredential.credential.generation,
                                rotatePrevious: true,
                                uid: this.config.tokenFileUid,
                                gid: this.config.tokenFileGid,
                            })
                            return renewedCredential
                        },
                        catch: (cause) => cause,
                    }).pipe(Effect.result)
                    if (Result.isSuccess(outcome)) {
                        renewed += 1
                    } else {
                        const reason = failureReason(outcome.failure)
                        failures.push({
                            credentialId: credential.credentialId,
                            reason,
                        })
                        yield* Effect.logWarning(
                            `workload credential renewal for ${credential.credentialId} failed: ${reason}`
                        )
                    }
                }
                return {
                    nowMs,
                    due: due.length,
                    renewed,
                    failures,
                }
            })
        }

        run(): ReturnType<WorkloadCredentialRenewalSchedulerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Workload credential renewal scheduler is disabled (WORKLOAD_CREDENTIAL_RENEWAL_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        this.tick().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `workload credential renewal tick failed: ${failureReason(cause)}`
                                )
                            )
                        )
                    )
                ),
                Schedule.forever
            ).pipe(Effect.asVoid)
        }
    }
}
