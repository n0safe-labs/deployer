import z from 'zod/v4'

import { managedDatabaseEngineSchema } from '@deployer/contracts-entities'

/**
 * Streaming-replication HA for a platform-managed POSTGRES database
 * (docs/architecture/44-postgres-pitr-ha.md, phase 4).
 *
 * Everything a caller sees here is metadata: member roles, service/volume names,
 * LSNs, lag, lease ownership and a safe audit sentence. The database password is
 * never part of an HA DTO. Replication credentials reuse the database's existing
 * encrypted password through the task environment, never a label.
 *
 * `single-node` is a first-class answer, not an error: a deployment that cannot
 * place a second task reports that it has no HA instead of pretending a replica
 * set exists.
 */

export const databaseHaTopologySchema = z.enum(['single-node', 'replica-set'])
export type DatabaseHaTopology = z.output<typeof databaseHaTopologySchema>

export const databaseHaStatusSchema = z.enum([
    'disabled',
    'single-node',
    'enabling',
    'active',
    'degraded',
    'failed',
])
export type DatabaseHaStatus = z.output<typeof databaseHaStatusSchema>

export const databaseHaMemberRoleSchema = z.enum(['primary', 'standby'])
export type DatabaseHaMemberRole = z.output<typeof databaseHaMemberRoleSchema>

export const databaseHaMemberStatusSchema = z.enum([
    'provisioning',
    'cloning',
    'streaming',
    'lagging',
    'degraded',
    'stopped',
    'promoting',
    'fenced',
    'failed',
])
export type DatabaseHaMemberStatus = z.output<
    typeof databaseHaMemberStatusSchema
>

export const databaseHaEventKindSchema = z.enum([
    'enable',
    'disable',
    'reconcile',
    'update',
    'failover',
    'promotion',
    'fence',
    'lease_refused',
    'reclone',
])
export type DatabaseHaEventKind = z.output<typeof databaseHaEventKindSchema>

export const databaseHaEventOutcomeSchema = z.enum([
    'succeeded',
    'refused',
    'failed',
])
export type DatabaseHaEventOutcome = z.output<
    typeof databaseHaEventOutcomeSchema
>

export const databaseHaMemberSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    role: databaseHaMemberRoleSchema,
    status: databaseHaMemberStatusSchema,
    /** The Swarm service that runs this member. */
    serviceName: z.string().min(1),
    /** The member's own named data volume; never shared with another member. */
    volumeName: z.string().min(1),
    /** The stable DNS name the member answers to inside the database overlay. */
    endpoint: z.string().min(1),
    /** The Swarm node the member is pinned to, when the reconciler could place it. */
    nodeId: z.string().nullable(),
    /** The primary's current WAL insert position last time it was observed. */
    lastLsn: z.string().nullable(),
    /** The last WAL position this member has replayed. */
    replayLsn: z.string().nullable(),
    lagBytes: z.number().int().nonnegative(),
    lagSeconds: z.number().int().nonnegative(),
    healthy: z.boolean(),
    lastSeenAt: z.date().nullable(),
    leaseEpoch: z.number().int().nonnegative(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type DatabaseHaMember = z.output<typeof databaseHaMemberSchema>

export const databaseHaLeaseSchema = z.object({
    /** The member that currently owns the writable-primary lease. */
    holderMemberId: z.uuid().nullable(),
    /** Monotonic fencing token. A promotion must match it. */
    epoch: z.number().int().nonnegative(),
    expiresAt: z.date().nullable(),
    held: z.boolean(),
})
export type DatabaseHaLease = z.output<typeof databaseHaLeaseSchema>

export const databaseHaEventSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    kind: databaseHaEventKindSchema,
    outcome: databaseHaEventOutcomeSchema,
    actor: z.string().nullable(),
    epoch: z.number().int().nonnegative(),
    /** The Postgres timeline the promoted primary started, when readable. */
    timeline: z.number().int().nonnegative().nullable(),
    fromPrimaryMemberId: z.uuid().nullable(),
    toPrimaryMemberId: z.uuid().nullable(),
    /** The WAL bytes the promoted standby had not replayed, when it could be measured. */
    dataLossBytes: z.number().int().nonnegative().nullable(),
    /** A safe sentence; it never contains a password or a conninfo secret. */
    message: z.string().min(1),
    createdAt: z.date(),
})
export type DatabaseHaEvent = z.output<typeof databaseHaEventSchema>

export const databaseHaStatusResponseSchema = z.object({
    databaseId: z.uuid(),
    engine: managedDatabaseEngineSchema,
    enabled: z.boolean(),
    topology: databaseHaTopologySchema,
    status: databaseHaStatusSchema,
    /** The stable endpoint applications use; it follows the writable primary. */
    endpoint: z.string().min(1),
    /** The desired standby count; the observed `standbys` are what exists now. */
    standbyCount: z.number().int().nonnegative(),
    autoFailover: z.boolean(),
    primary: databaseHaMemberSchema.nullable(),
    standbys: z.array(databaseHaMemberSchema),
    lease: databaseHaLeaseSchema,
    /** The worst measured lag across standbys; 0 when there is no standby. */
    maxLagBytes: z.number().int().nonnegative(),
    maxLagSeconds: z.number().int().nonnegative(),
    lastFailoverAt: z.date().nullable(),
    /** A safe sentence naming the last convergence failure. */
    lastError: z.string().nullable(),
    message: z.string().min(1),
    lastEvent: databaseHaEventSchema.nullable(),
})
export type DatabaseHaStatusResponse = z.output<
    typeof databaseHaStatusResponseSchema
>

export const databaseHaEnableInputSchema = z
    .object({
        /** Number of streaming standbys to run beside the primary. */
        standbyCount: z.number().int().min(1).max(3).default(1),
        /**
         * Automatic failover stays OFF until an operator turns it on. A manual
         * failover always requires `confirm: true`, independent of this flag.
         */
        autoFailover: z.boolean().default(false),
    })
    .default({ standbyCount: 1, autoFailover: false })
export type DatabaseHaEnableInput = z.input<typeof databaseHaEnableInputSchema>

/**
 * Update the persisted HA policy/topology without a full disable/re-enable:
 * `autoFailover` flips the policy, `standbyCount` resizes the replica set and
 * the service reconciles standbys. At least one field is required.
 */
export const databaseHaUpdateInputSchema = z.object({
    standbyCount: z.number().int().min(1).max(3).optional(),
    autoFailover: z.boolean().optional(),
})
export type DatabaseHaUpdateInput = z.input<typeof databaseHaUpdateInputSchema>

export const databaseHaFailoverInputSchema = z.object({
    /** A real failover stops the old primary and promotes a standby. */
    confirm: z.boolean().default(false),
    /**
     * Explicit candidate; omitted = the most advanced healthy standby. A
     * candidate that cannot win the lease is refused, never guessed.
     */
    targetMemberId: z.uuid().optional(),
    /** Why the operator initiated it; included in the audit sentence. */
    reason: z.string().min(1).max(500).optional(),
})
export type DatabaseHaFailoverInput = z.input<
    typeof databaseHaFailoverInputSchema
>

export const databaseHaFailoverResultSchema = z.object({
    databaseId: z.uuid(),
    promoted: databaseHaMemberSchema,
    previousPrimary: databaseHaMemberSchema.nullable(),
    /** How the old primary was fenced. `none` means it was already stopped. */
    fencing: z.enum(['stopped', 'read-only', 'none']),
    leaseEpoch: z.number().int().nonnegative(),
    /** The new Postgres timeline, when the promoted primary reported it. */
    timeline: z.number().int().nonnegative().nullable(),
    /**
     * The WAL bytes the new primary had not replayed when it was promoted: the
     * data-loss window of this failover.
     */
    dataLossBytes: z.number().int().nonnegative(),
    verifiedWrites: z.boolean(),
    performedAt: z.date(),
    auditEventId: z.uuid(),
    message: z.string().min(1),
})
export type DatabaseHaFailoverResult = z.output<
    typeof databaseHaFailoverResultSchema
>
