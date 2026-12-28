import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CertificateInventoryService } from '@deployer/shared/core/modules/domain/certificates/certificate-inventory.service'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { NodeInventoryService } from '@deployer/shared/core/modules/swarm/services/node-inventory.service'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeEvacuationService } from '@/modules/cluster/services/node-evacuation/node-evacuation.service'
import {
    PREVIEW_TTL_SWEEP_LIMIT,
    PreviewTtlService,
} from '@/modules/git-providers/previews/services/preview-ttl/preview-ttl.service'
import { PreviewTtlCleanupService } from '@/modules/providers/code/github/services/preview-ttl-cleanup/preview-ttl-cleanup.service'
import { IngressEdgeService } from '@/modules/reachability/services/ingress-edge/ingress-edge.service'
import { MeshHealthMonitorService } from '@/modules/reachability/services/mesh-health-monitor'
import { StatusChecksService } from '@/modules/status-checks/services/status-checks/status-checks.service'

import { WorkerTasksController } from './worker-tasks.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so validation, the access declaration and the Effect handler run.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireSystemActor: passThrough }
    }
)

const TTL_RESULT = { expired: 2, destroyed: 1, alreadyGone: 1, failed: 0 }
const SWEEP = { sweepId: 'sweep-1' }
const RECONCILED = [{ lane: 'public', name: 'example.com', status: 'synced' }]

describe('WorkerTasksController', () => {
    const controller = new WorkerTasksController()
    let runOnce: ReturnType<typeof vi.fn>
    let tryAcquire: ReturnType<typeof vi.fn>
    let sweepExpired: ReturnType<typeof vi.fn>
    let refresh: ReturnType<typeof vi.fn>
    let reconcileDns: ReturnType<typeof vi.fn>
    let tick: ReturnType<typeof vi.fn>
    let inventoryTick: ReturnType<typeof vi.fn>
    let sweepOnce: ReturnType<typeof vi.fn>
    let runCleanup: ReturnType<typeof vi.fn>
    let runOrphanGc: ReturnType<typeof vi.fn>

    beforeEach(() => {
        vi.clearAllMocks()
        runOnce = vi.fn(() => Effect.void)
        tryAcquire = vi.fn(() => Effect.succeed(true))
        sweepExpired = vi.fn(() => Effect.succeed(TTL_RESULT))
        refresh = vi.fn(() => Effect.void)
        reconcileDns = vi.fn(() => Effect.succeed(RECONCILED))
        tick = vi.fn(() => Effect.void)
        inventoryTick = vi.fn(() => Effect.succeed(4))
        sweepOnce = vi.fn(() => Effect.succeed(SWEEP))
        runCleanup = vi.fn(() => Effect.void)
        runOrphanGc = vi.fn(() => Effect.void)
    })

    function call(task: string) {
        const context = effectContext(
            Context.empty().pipe(
                Context.add(StatusChecksService, { runOnce } as never),
                Context.add(ControlPlaneLeaderService, { tryAcquire } as never),
                Context.add(PreviewTtlService, { sweepExpired } as never),
                Context.add(
                    CertificateInventoryService,
                    { refresh } as never
                ),
                Context.add(IngressEdgeService, { reconcileDns } as never),
                Context.add(MeshHealthMonitorService, { tick } as never),
                Context.add(
                    NodeInventoryService,
                    { tick: inventoryTick } as never
                ),
                Context.add(NodeEvacuationService, { sweepOnce } as never),
                Context.add(
                    PreviewTtlCleanupService,
                    { runCleanup, runOrphanGc } as never
                )
            )
        )
        return callProcedure<{ result: unknown }>(
            controller.run(),
            { task },
            context
        )
    }

    it('runs the lease-gated status check sweep', async () => {
        expect(await call('status-checks-sweep')).toEqual({ result: null })
        expect(tryAcquire).toHaveBeenCalledTimes(1)
        expect(runOnce).toHaveBeenCalledTimes(1)
    })

    it('runs the preview TTL sweep with the bounded limit', async () => {
        expect(await call('preview-ttl-sweep')).toEqual({ result: TTL_RESULT })
        expect(sweepExpired).toHaveBeenCalledWith(PREVIEW_TTL_SWEEP_LIMIT)
    })

    it('refreshes the certificate inventory', async () => {
        expect(await call('certificate-inventory-refresh')).toEqual({
            result: null,
        })
        expect(refresh).toHaveBeenCalledTimes(1)
    })

    it('reconciles ingress DNS', async () => {
        expect(await call('ingress-dns-reconcile')).toEqual({
            result: RECONCILED,
        })
        expect(reconcileDns).toHaveBeenCalledTimes(1)
    })

    it('ticks the mesh health monitor', async () => {
        expect(await call('mesh-health-tick')).toEqual({ result: undefined })
        expect(tick).toHaveBeenCalledTimes(1)
    })

    it('syncs the node inventory', async () => {
        expect(await call('node-inventory-sync')).toEqual({ result: 4 })
        expect(inventoryTick).toHaveBeenCalledTimes(1)
    })

    it('runs the automatic node evacuation sweep', async () => {
        expect(await call('node-evacuation-sweep')).toEqual({ result: SWEEP })
        expect(sweepOnce).toHaveBeenCalledWith({ trigger: 'automatic' })
    })

    it('runs the preview cleanup sweep', async () => {
        expect(await call('preview-cleanup-sweep')).toEqual({ result: null })
        expect(runCleanup).toHaveBeenCalledTimes(1)
        expect(runOrphanGc).not.toHaveBeenCalled()
    })

    it('runs the preview orphan GC', async () => {
        expect(await call('preview-orphan-gc')).toEqual({ result: null })
        expect(runOrphanGc).toHaveBeenCalledTimes(1)
        expect(runCleanup).not.toHaveBeenCalled()
    })
})
