import { Clock, Context, Effect } from 'effect'

import {
    AuditUnavailableError,
    type UnixAuditEntry,
    type UnixAuditSinkShape,
} from '@deployer/effect-unix'

import {
    runtimeAuditEventInput,
    runtimeAuditEventsToJsonl,
    type RuntimeAuditCheckpoint,
    type RuntimeAuditEvent,
    type RuntimeAuditVerification,
} from '../rules/runtime-audit/runtime-audit'

import type { RuntimeGovernanceStoreShape } from '../../../local/runtime-audit-store/runtime-audit-store'

const unavailable = () => new AuditUnavailableError()

/**
 * The runtime app door's audit service: implements the transport's optional
 * `UnixAuditSinkShape` plus verification, checkpointing and JSONL export over
 * the node-local hash-chained SQLite store.
 *
 * Every store failure maps to the typed `AuditUnavailableError` with a fixed
 * caller-safe message; the store's error message never reaches the caller or
 * a log.
 */
export type RuntimeAuditServiceShape = UnixAuditSinkShape & {
    readonly verify: () => Effect.Effect<
        RuntimeAuditVerification,
        AuditUnavailableError
    >
    readonly checkpoint: () => Effect.Effect<
        RuntimeAuditCheckpoint,
        AuditUnavailableError
    >
    readonly exportJsonl: () => Effect.Effect<string, AuditUnavailableError>
    readonly events: () => Effect.Effect<
        readonly RuntimeAuditEvent[],
        AuditUnavailableError
    >
}

export class RuntimeAuditServiceImpl implements RuntimeAuditServiceShape {
    constructor(
        private readonly store: Pick<
            RuntimeGovernanceStoreShape,
            | 'appendAuditEvent'
            | 'auditEvents'
            | 'appendAuditCheckpoint'
            | 'verifyAudit'
        >
    ) {}

    record(entry: UnixAuditEntry): Effect.Effect<void, AuditUnavailableError> {
        return this.store
            .appendAuditEvent(runtimeAuditEventInput(entry))
            .pipe(Effect.asVoid, Effect.mapError(unavailable))
    }

    verify(): Effect.Effect<RuntimeAuditVerification, AuditUnavailableError> {
        return this.store.verifyAudit().pipe(Effect.mapError(unavailable))
    }

    checkpoint(): Effect.Effect<RuntimeAuditCheckpoint, AuditUnavailableError> {
        return Effect.gen({ self: this }, function* () {
            const createdAt = yield* Clock.currentTimeMillis
            return yield* this.store.appendAuditCheckpoint(createdAt)
        }).pipe(Effect.mapError(unavailable))
    }

    events(): Effect.Effect<
        readonly RuntimeAuditEvent[],
        AuditUnavailableError
    > {
        return this.store.auditEvents().pipe(Effect.mapError(unavailable))
    }

    exportJsonl(): Effect.Effect<string, AuditUnavailableError> {
        return this.events().pipe(Effect.map(runtimeAuditEventsToJsonl))
    }
}

/** The runtime app door's audit tag; `live` is the implementation class above. */
export class RuntimeAuditService extends Context.Service<
    RuntimeAuditService,
    RuntimeAuditServiceShape
>()('node-agent/RuntimeAuditService') {
    static readonly live = RuntimeAuditServiceImpl
}
