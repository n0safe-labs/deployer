import { describe, expect, it } from 'vitest'

import {
    runbookContract,
    runbookSystemDispatchBodySchema,
    runbookTriggerKindSchema,
} from '@deployer/runtime-contracts/modules/automation'
import {
    collectContractRoutes,
    collectControllerRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

import { RunbookController } from './controllers/runbook.controller'
import { RunbooksModule } from './runbooks.module'
import { RunbookExecutor } from './services/runbook-executor/runbook-executor.service'
import { RunbookScheduler } from './services/runbook-scheduler/runbook-scheduler.service'
import { RunbookService } from './services/runbook/runbook.service'

/**
 * The module is imported by Worker B's `AutomationModule`; this spec fails if
 * the class, its controller or the contract subpath stops resolving.
 */
describe('RunbooksModule wiring', () => {
    it('exports the module, controller and effect services', () => {
        expect(RunbooksModule).toBeDefined()
        expect(RunbookController).toBeDefined()
        expect(RunbookService).toBeDefined()
        expect(RunbookExecutor).toBeDefined()
        expect(RunbookScheduler).toBeDefined()
    })

    it('exposes the runbook contract router with the webhook trigger kind', () => {
        expect(runbookContract).toBeDefined()
        expect(runbookTriggerKindSchema.options).toContain('webhook')
        expect(
            runbookSystemDispatchBodySchema.safeParse({
                trigger: 'webhook',
                dedupeKey: 'deploy:prod',
                reason: 'inbound webhook',
            }).success
        ).toBe(true)
    })

    it('exposes the signed system-dispatch contract and controller route', () => {
        expect(typeof RunbookController.prototype.dispatchSystem).toBe(
            'function'
        )
        expect(
            collectContractRoutes(runbookContract)
                .map(routeKey)
                .includes('POST /runbooks/system-dispatch')
        ).toBe(true)
        expect(
            collectControllerRoutes([RunbookController])
                .map(routeKey)
                .includes('POST /runbooks/system-dispatch')
        ).toBe(true)
    })
})
