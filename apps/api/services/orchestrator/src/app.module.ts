import { resolve } from 'node:path'

import { Module } from '@nestjs/common'

import type { RuntimeMode } from '@deployer/orchestrator'

import { OrchestratorController } from './orchestrator.controller'
import {
    ORCHESTRATOR_MODE,
    ORCHESTRATOR_STATE_FILE,
    OrchestratorService,
} from './orchestrator.service'

function runtimeMode(): RuntimeMode {
    const value = (
        process.env.ORCHESTRATOR_MODE ??
        process.env.DEPLOYER_MODE ??
        'swarm'
    ).toLowerCase()
    return value === 'compose' ? 'compose' : 'swarm'
}

@Module({
    controllers: [OrchestratorController],
    providers: [
        OrchestratorService,
        {
            provide: ORCHESTRATOR_STATE_FILE,
            useValue:
                process.env.ORCHESTRATOR_STATE_FILE ??
                resolve(process.cwd(), '.orchestrator-state.json'),
        },
        { provide: ORCHESTRATOR_MODE, useValue: runtimeMode() },
    ],
})
export class OrchestratorAppModule {}
