import { Context, Effect } from 'effect'

import {
    AUDIT_GENESIS_HASH,
    type MeshRosterEvent,
    type RosterEventKind,
} from '@deployer/node-agent-contracts'

import { nodeAgentLog } from '@/observability/log'

import {
    AgentStore,
    type AgentStoreError,
} from '../../../../local/agent-store/agent-store'
import {
    auditCheckpointOf,
    auditEventHash,
    auditEventsToJsonl,
    auditPayloadHash,
    auditSignatureValid,
    type AuditEntryBody,
    verifyAuditTrail,
} from '../../rules/audit-event/audit-event'

import { NodeIdentity } from '../node-identity.service'
import { SettingSigner } from '../setting-signer.service'

export type AuditEntryInput = {
    readonly kind: RosterEventKind
    readonly subject: string
    /** The value that changed, hashed and never stored. Absent when the change carries no payload. */
    readonly payload?: string
}

export type AuditTrailShape = {
    /**
     * Appends the next entry to this node's chain: sequence after its own last entry, linked to its hash, signed with the
     * key this node already signs its roster settings with (F-01), so one identity covers both.
     */
    readonly append: (
        entry: AuditEntryInput
    ) => Effect.Effect<
        MeshRosterEvent,
        { readonly operation: string },
        AgentStore | NodeIdentity | SettingSigner
    >
    /** Stores the entries of a peer's view it does not have yet. Returns how many were added. Invalid ones are dropped. */
    readonly absorb: (
        events: readonly MeshRosterEvent[]
    ) => Effect.Effect<number, AgentStoreError, AgentStore>
    /**
     * Walks every chain and lists what does not hold. With `checkpoint`, an intact trail has its heads pinned, so a later
     * whole-chain rewrite cannot pass verification.
     */
    readonly verify: (options?: {
        readonly checkpoint?: boolean
    }) => Effect.Effect<ReturnType<typeof verifyAuditTrail>, never, AgentStore>
    /** The whole trail as JSON Lines, one entry per line. Empty when the store cannot be read (the report says so). */
    readonly exportJsonl: () => Effect.Effect<string, never, AgentStore>
}

/** A store that cannot be read is not a valid trail: say so instead of returning an empty, "clean" log. */
const unreadable = (): ReturnType<typeof verifyAuditTrail> => ({
    ok: false,
    entries: 0,
    actors: [],
    violations: [
        {
            actor: '*',
            seq: 0,
            code: 'gap',
            detail: 'the local audit store could not be read',
        },
    ],
    checkpoint: null,
})

/** The audit trail this node holds, appended locally and filled in by gossip. */
export class AuditTrail extends Context.Service<AuditTrail, AuditTrailShape>()(
    'node-agent/AuditTrail'
) {
    static readonly live = class AuditTrailImpl implements AuditTrailShape {
        append(entry: AuditEntryInput) {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const self = yield* NodeIdentity
                const signer = yield* SettingSigner
                const publicKey = yield* signer.publicKey()
                const mine = (yield* store.events()).filter(
                    (event) => event.actor === self.nodeId
                )
                const last: MeshRosterEvent | undefined = mine[mine.length - 1]
                const body: AuditEntryBody = {
                    actor: self.nodeId,
                    seq: (last?.seq ?? 0) + 1,
                    prev: last?.hash ?? AUDIT_GENESIS_HASH,
                    kind: entry.kind,
                    subject: entry.subject,
                    payloadHash: auditPayloadHash(entry.payload ?? ''),
                    issuedAt: Date.now(),
                    publicKey,
                }
                const hash = auditEventHash(body)
                const signature = yield* signer.signBytes(hash)
                const event = { ...body, hash, signature }
                yield* store.appendEvent(event)
                return event
            })
        }

        absorb(events: readonly MeshRosterEvent[]) {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                let added = 0
                for (const event of events) {
                    // A peer may relay another actor's entry; it must be that actor's own signature that holds.
                    if (
                        auditEventHash(event) !== event.hash ||
                        !auditSignatureValid(event)
                    ) {
                        continue
                    }
                    if (yield* store.appendEvent(event)) added += 1
                }
                return added
            })
        }

        verify(options?: { readonly checkpoint?: boolean }) {
            const checkpoint = options?.checkpoint ?? false
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const events = yield* store.events()
                const latest = (yield* store.checkpoints())[0] ?? null
                const report = verifyAuditTrail(events, latest)
                if (!checkpoint || !report.ok) return report
                // Only an intact trail is pinned: a checkpoint over a broken chain would freeze the tampered heads.
                const pinned = auditCheckpointOf(events, Date.now())
                yield* store.putCheckpoint(pinned).pipe(
                    Effect.catch((error) =>
                        Effect.sync(() => {
                            nodeAgentLog.warn(
                                `could not write the audit checkpoint: ${error.operation}`
                            )
                        })
                    )
                )
                return { ...report, checkpoint: pinned }
            }).pipe(Effect.catch(() => Effect.succeed(unreadable())))
        }

        exportJsonl() {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                return auditEventsToJsonl(yield* store.events())
            }).pipe(Effect.catch(() => Effect.succeed('')))
        }
    }
}
