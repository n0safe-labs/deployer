import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { CertificateInventoryService } from '@deployer/shared/core/modules/domain/certificates/certificate-inventory.service'
import { NodeInventoryService } from '@deployer/shared/core/modules/swarm/services/node-inventory.service'
import { fleetWorkerTasksContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NodeEvacuationService } from '@/modules/cluster/services/node-evacuation/node-evacuation.service'
import {
    PREVIEW_TTL_SWEEP_LIMIT,
    PreviewTtlService,
} from '@/modules/git-providers/previews/services/preview-ttl/preview-ttl.service'
import { PreviewTtlCleanupService } from '@/modules/providers/code/github/services/preview-ttl-cleanup/preview-ttl-cleanup.service'
import { IngressEdgeService } from '@/modules/reachability/services/ingress-edge/ingress-edge.service'
import { MeshHealthMonitorService } from '@/modules/reachability/services/mesh-health-monitor'
import { statusCheckSweep } from '@/modules/status-checks/services/status-check-scheduler/status-check-scheduler'

/**
 * Fleet owns these scheduled maintenance tasks; the standalone worker calls them
 * one-shot over the peer contract with a system actor scoped to audience `fleet`.
 */
const DELEGATED_REASON =
    'fleet owns these scheduled maintenance tasks; the standalone worker signs system-actor requests scoped to audience fleet'

/**
 * Internal one-shot worker task surface.
 *
 * Each task delegates to the feature service that already owns the behavior; no
 * periodic loop runs in the API process. System-actor requests only, never on the
 * public `fleetServiceContract`.
 */
@Controller()
export class WorkerTasksController {
    @Implement(fleetWorkerTasksContract.run)
    run() {
        return procedure(fleetWorkerTasksContract.run)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                switch (input.task) {
                    case 'status-checks-sweep':
                        yield* statusCheckSweep().pipe(Effect.orDie)
                        return { result: null }
                    case 'preview-ttl-sweep': {
                        const ttl = yield* PreviewTtlService
                        return {
                            result: yield* ttl.sweepExpired(
                                PREVIEW_TTL_SWEEP_LIMIT
                            ),
                        }
                    }
                    case 'certificate-inventory-refresh': {
                        const certs = yield* CertificateInventoryService
                        yield* certs.refresh()
                        return { result: null }
                    }
                    case 'ingress-dns-reconcile': {
                        const ingress = yield* IngressEdgeService
                        return { result: yield* ingress.reconcileDns() }
                    }
                    case 'mesh-health-tick': {
                        const monitor = yield* MeshHealthMonitorService
                        return { result: yield* monitor.tick() }
                    }
                    case 'node-inventory-sync': {
                        const inventory = yield* NodeInventoryService
                        return { result: yield* inventory.tick() }
                    }
                    case 'node-evacuation-sweep': {
                        const evacuation = yield* NodeEvacuationService
                        return {
                            result: yield* evacuation.sweepOnce({
                                trigger: 'automatic',
                            }),
                        }
                    }
                    case 'preview-cleanup-sweep': {
                        const cleanup = yield* PreviewTtlCleanupService
                        yield* cleanup.runCleanup()
                        return { result: null }
                    }
                    case 'preview-orphan-gc': {
                        const cleanup = yield* PreviewTtlCleanupService
                        yield* cleanup.runOrphanGc()
                        return { result: null }
                    }
                }
            })
    }
}
