import { Effect, type Context } from 'effect'

import {
    LeaseStoreNotReadyError,
    type ControlPlaneLeaseAcquired,
    type ControlPlaneLeaseRecorder,
    type ControlPlaneLeaseReleased,
    type ControlPlaneLeaseRenewed,
} from './control-plane-leader.service'
import type { PlatformControlStoreShape } from '../../platform-control/platform-control.store'
import type { DatabaseShape } from '../storage'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

/**
 * Persists control-plane lease holds to `control_plane_leases` (migration 0131).
 *
 * ── WHY THIS IS A PLAIN ADAPTER, NOT A SERVICE ──────────────────────────────
 * It is the Promise edge of a warning channel: the leader service calls it fire-and-forget and swallows a failure.
 * A `Context.Service` tag would put it in the DI graph without a caller that could usefully `yield*` it, so the module
 * constructs it with the same Effect `PgClient` (`new PostgresControlPlaneLeaseRecorder(client)`) and passes it as the
 * leader's second argument.
 *
 * ── WHY RAW SQL ────────────────────────────────────────────────────────────
 * The statements are one-row upserts keyed by the table's primary key, written next to each other; the table shape
 * lives in `packages/nest/schema/src/global/platform/control-plane-lease.ts` and migration 0131. A Drizzle handle
 * would add a second schema object to keep in sync for three fixed statements.
 *
 * When a `PlatformControlStore` is provided, writes go through it instead (the split-database seam); the raw-SQL
 * fallback stays for callers/tests that construct the recorder with only a client.
 *
 * Every update is scoped by `holderId`: a process that lost the lease must not overwrite the new holder's deadline
 * with its own heartbeat.
 */
export class PostgresControlPlaneLeaseRecorder implements ControlPlaneLeaseRecorder {
    private ready = false

    constructor(
        private readonly client: PgClientShape,
        private readonly platform?: PlatformControlStoreShape,
        private readonly platformDatabase?: DatabaseShape
    ) {}

    /**
     * Local databases must have migration 0131 applied before recorder writes.
     * A split-database remote store is on another database; skip the local probe
     * and let the leader's retry/backoff handle its missing relation.
     *
     * With a local platform store over a dedicated `platform_db`, the probe must
     * run on the PLATFORM handle (the advisory-lock session stays on the global
     * pool). Standalone callers that pass no platform handle keep probing the
     * client they write through.
     */
    private probeClient(): PgClientShape {
        return this.platform !== undefined && this.platformDatabase !== undefined
            ? this.platformDatabase.db.$client
            : this.client
    }

    private async ensureStoreReady(): Promise<void> {
        if (this.platform?.remote === true || this.ready) return
        const rows = await Effect.runPromise(
            this.probeClient().unsafe<{ present?: boolean }>(
                "SELECT to_regclass('public.control_plane_leases') IS NOT NULL AS present",
                []
            )
        )
        if (rows[0]?.present !== true) throw new LeaseStoreNotReadyError()
        this.ready = true
    }

    private async run(
        sql: string,
        params: ReadonlyArray<unknown>
    ): Promise<void> {
        await Effect.runPromise(
            this.client
                .unsafe<Record<string, unknown>>(sql, params)
                .pipe(Effect.asVoid)
        )
    }

    async recordAcquired(record: ControlPlaneLeaseAcquired): Promise<void> {
        await this.ensureStoreReady()
        if (this.platform !== undefined) {
            await Effect.runPromise(this.platform.recordLeaseAcquired(record))
            return
        }
        await this.run(
            `INSERT INTO control_plane_leases
                (lease, holder_id, epoch, acquired_at, renewed_at, expires_at, released_at)
             VALUES ($1, $2, $3, $4, $4, $5, NULL)
             ON CONFLICT (lease) DO UPDATE SET
                holder_id = EXCLUDED.holder_id,
                epoch = EXCLUDED.epoch,
                acquired_at = EXCLUDED.acquired_at,
                renewed_at = EXCLUDED.renewed_at,
                expires_at = EXCLUDED.expires_at,
                released_at = NULL`,
            [
                record.lease,
                record.holderId,
                record.epoch,
                record.acquiredAt,
                record.expiresAt,
            ]
        )
    }

    async recordReleased(record: ControlPlaneLeaseReleased): Promise<void> {
        await this.ensureStoreReady()
        if (this.platform !== undefined) {
            await Effect.runPromise(this.platform.recordLeaseReleased(record))
            return
        }
        await this.run(
            `UPDATE control_plane_leases
                SET released_at = $3
              WHERE lease = $1 AND holder_id = $2`,
            [record.lease, record.holderId, record.releasedAt]
        )
    }

    async recordRenewed(record: ControlPlaneLeaseRenewed): Promise<void> {
        await this.ensureStoreReady()
        if (this.platform !== undefined) {
            await Effect.runPromise(this.platform.recordLeaseRenewed(record))
            return
        }
        await this.run(
            `UPDATE control_plane_leases
                SET renewed_at = $3, expires_at = $4
              WHERE lease = $1 AND holder_id = $2`,
            [record.lease, record.holderId, record.renewedAt, record.expiresAt]
        )
    }
}
