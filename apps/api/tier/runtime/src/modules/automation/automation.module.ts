import { createModuleContext } from '@deployer/nest-effect'

import { RotationModule } from './rotation/rotation.module'
import { RunbooksModule } from './runbooks/runbooks.module'

/**
 * Automation: the operator-triggered and scheduled work that is not a deploy.
 *
 * Two domains live under this parent so a runtime root imports ONE module:
 *
 *  - `RunbooksModule` (workstream A): the runbook catalogue, execution ledger
 *    and its own scheduled worker.
 *  - `RotationModule` (workstream B): secret rotation policies, the leader
 *    lease, the run ledger and the leases of the credentials rotations issue.
 *
 * The parent owns no controller or provider of its own. Register it in
 * `apps/api/tier/runtime/src/app.module.ts` beside `SchedulesModule`.
 */
export class AutomationModule extends createModuleContext({
    imports: [RunbooksModule, RotationModule],
}) {}
