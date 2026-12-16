import { Context, Duration, Effect, Schedule } from 'effect'

import type { AuditUnavailableError } from '@deployer/effect-unix'

import { RuntimeAuditService } from './runtime-audit.service'

import type {
    RuntimeAuditCheckpoint,
    RuntimeAuditRetentionApplyResult,
    RuntimeAuditRetentionPolicyLimits,
} from '../rules/runtime-audit/runtime-audit'

/** Retention limits configured for the node's periodic governance pass. */
export type RuntimeGovernanceRetentionPolicy =
    RuntimeAuditRetentionPolicyLimits & {
        readonly enabled: boolean
    }

export type RuntimeGovernanceScheduleOptions = {
    readonly checkpointIntervalMs?: number
    readonly retentionPolicy?: RuntimeGovernanceRetentionPolicy
    readonly now?: () => number
}

export type RuntimeGovernanceScheduleConfig = {
    readonly checkpointIntervalMs: number
    readonly retentionPolicy: RuntimeGovernanceRetentionPolicy
}

const DEFAULT_CHECKPOINT_INTERVAL_MS = 5 * 60 * 1000

const positiveInt = (value: string | undefined, fallback: number): number => {
    if (value === undefined || value.trim() === '') return fallback
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const optionalPositiveInt = (value: string | undefined): number | null => {
    if (value === undefined || value.trim() === '') return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

/** Reads the scheduler cadence + retention limits from the node's environment. */
export function resolveRuntimeGovernanceSchedule(
    env: Readonly<Record<string, string | undefined>>
): RuntimeGovernanceScheduleConfig {
    const maxAgeMs = optionalPositiveInt(env.RUNTIME_AUDIT_RETENTION_MAX_AGE_MS)
    const maxEvents = optionalPositiveInt(
        env.RUNTIME_AUDIT_RETENTION_MAX_EVENTS
    )
    const maxBytes = optionalPositiveInt(env.RUNTIME_AUDIT_RETENTION_MAX_BYTES)
    return {
        checkpointIntervalMs: positiveInt(
            env.RUNTIME_AUDIT_GOVERNANCE_INTERVAL_MS,
            DEFAULT_CHECKPOINT_INTERVAL_MS
        ),
        retentionPolicy: {
            enabled: env.RUNTIME_AUDIT_RETENTION_ENABLED !== 'false',
            maxAgeMs,
            maxEvents,
            maxBytes,
        },
    }
}

export type RuntimeGovernanceTickResult = {
    readonly checkpoint: RuntimeAuditCheckpoint
    readonly retention: RuntimeAuditRetentionApplyResult | null
    readonly now: number
}

export type RuntimeGovernanceSchedulerShape = {
    readonly config: RuntimeGovernanceScheduleConfig
    /** One governance pass: anchor a checkpoint, then apply anchored retention. */
    readonly tick: (input?: {
        readonly now?: number
    }) => Effect.Effect<
        RuntimeGovernanceTickResult,
        AuditUnavailableError,
        RuntimeAuditService
    >
    /** Background loop for Nest lifecycle binding; sleeps first and never fails the host. */
    readonly run: () => Effect.Effect<void, never, RuntimeAuditService>
}

export class RuntimeGovernanceScheduler extends Context.Service<
    RuntimeGovernanceScheduler,
    RuntimeGovernanceSchedulerShape
>()('node-agent/RuntimeGovernanceScheduler') {
    static readonly live = class RuntimeGovernanceSchedulerImpl implements RuntimeGovernanceSchedulerShape {
        readonly config: RuntimeGovernanceScheduleConfig
        private readonly now: () => number

        constructor(options: RuntimeGovernanceScheduleOptions = {}) {
            const retentionPolicy = options.retentionPolicy ?? {
                enabled: true,
                maxAgeMs: null,
                maxEvents: null,
                maxBytes: null,
            }
            this.config = {
                checkpointIntervalMs:
                    options.checkpointIntervalMs ??
                    DEFAULT_CHECKPOINT_INTERVAL_MS,
                retentionPolicy,
            }
            if (
                !Number.isSafeInteger(this.config.checkpointIntervalMs) ||
                this.config.checkpointIntervalMs < 1
            ) {
                throw new RangeError(
                    'RuntimeGovernanceScheduler: checkpointIntervalMs must be a positive safe integer'
                )
            }
            this.now = options.now ?? (() => Date.now())
        }

        tick(input?: {
            readonly now?: number
        }): ReturnType<RuntimeGovernanceSchedulerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const now = input?.now ?? this.now()
                const audit = yield* RuntimeAuditService
                const checkpoint = yield* audit.checkpoint()
                const policy = this.config.retentionPolicy
                const hasLimit =
                    policy.maxAgeMs != null ||
                    policy.maxEvents != null ||
                    policy.maxBytes != null
                const retention =
                    policy.enabled && hasLimit
                        ? yield* audit.applyRetention({
                              now,
                              maxAgeMs: policy.maxAgeMs ?? null,
                              maxEvents: policy.maxEvents ?? null,
                              maxBytes: policy.maxBytes ?? null,
                          })
                        : null
                return { checkpoint, retention, now }
            })
        }

        run(): ReturnType<RuntimeGovernanceSchedulerShape['run']> {
            return Effect.repeat(
                Effect.sleep(
                    Duration.millis(this.config.checkpointIntervalMs)
                ).pipe(
                    Effect.andThen(
                        this.tick().pipe(Effect.catchCause(() => Effect.void))
                    )
                ),
                Schedule.forever
            ).pipe(Effect.asVoid)
        }
    }
}
