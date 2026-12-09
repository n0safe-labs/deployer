import type {
    ControlPlaneLeaseAcquired,
    ControlPlaneLeaseRecorder,
    ControlPlaneLeaseReleased,
    ControlPlaneLeaseRenewed,
} from './control-plane-leader.service'
import type { Pool } from 'pg'

/**
 * Persists control-plane lease holds to `control_plane_leases` (migration 0131).
 *
 * ── WHY THIS IS A PLAIN ADAPTER, NOT A SERVICE ──────────────────────────────
 * It is the Promise edge of a warning channel: the leader service calls it fire-and-forget and swallows a failure.
 * A `Context.Service` tag would put it in the DI graph without a caller that could usefully `yield*` it, so the module
 * constructs it with the same pool (`new PostgresControlPlaneLeaseRecorder(pool)`) and passes it as the leader's
 * second argument.
 *
 * ── WHY RAW SQL ────────────────────────────────────────────────────────────
 * The statements are one-row upserts keyed by the table's primary key, written next to each other; the table shape
 * lives in `packages/nest/schema/src/global/platform/control-plane-lease.ts` and migration 0131. A Drizzle handle
 * would add a second schema object to keep in sync for three fixed statements.
 *
 * Every update is scoped by `holderId`: a process that lost the lease must not overwrite the new holder's deadline
 * with its own heartbeat.
 */
export class PostgresControlPlaneLeaseRecorder implements ControlPlaneLeaseRecorder {
    constructor(private readonly pool: Pool) {}

    async recordAcquired(record: ControlPlaneLeaseAcquired): Promise<void> {
        await this.pool.query(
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
        await this.pool.query(
            `UPDATE control_plane_leases
                SET released_at = $3
              WHERE lease = $1 AND holder_id = $2`,
            [record.lease, record.holderId, record.releasedAt]
        )
    }

    async recordRenewed(record: ControlPlaneLeaseRenewed): Promise<void> {
        await this.pool.query(
            `UPDATE control_plane_leases
                SET renewed_at = $3, expires_at = $4
              WHERE lease = $1 AND holder_id = $2`,
            [record.lease, record.holderId, record.renewedAt, record.expiresAt]
        )
    }
}
