import { resolve } from 'node:path'

import { createModuleContext } from '@deployer/nest-effect'
import type { RuntimeMode } from '@deployer/orchestrator'

import { OrchestratorController } from './orchestrator.controller'
import { OrchestratorService } from './orchestrator.service'

function mode(): RuntimeMode {
    const value = (
        process.env.ORCHESTRATOR_MODE ??
        process.env.DEPLOYER_MODE ??
        'swarm'
    ).toLowerCase()
    return value === 'compose' ? 'compose' : 'swarm'
}

export class OrchestratorDomainModule extends createModuleContext(
    {
        controllers: [OrchestratorController],
        providers: [
            {
                provide: OrchestratorService,
                useFactory: () =>
                    new OrchestratorService.live(
                        process.env.ORCHESTRATOR_STATE_FILE ??
                            resolve(
                                process.cwd(),
                                '.orchestrator-state.json'
                            ),
                        mode()
                    ),
            },
        ],
    },
    OrchestratorService
) {}
