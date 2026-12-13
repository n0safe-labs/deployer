import { describe, expect, it } from 'vitest'

import { runbookContract } from '@deployer/runtime-contracts/modules/automation'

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

    it('exposes the runbook contract router', () => {
        expect(runbookContract).toBeDefined()
    })
})
