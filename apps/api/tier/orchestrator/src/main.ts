import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
import '@deployer/shared/core/orpc/context'

import { apiServicePort } from '@deployer/env'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'
import { bootstrapApiServer } from '@deployer/shared/server'

import { OrchestratorServiceModule } from './app.module'

import type { Server } from 'node:http'

const PORT = apiServicePort('orchestrator')
const NAME = 'svc-orchestrator'

const rootModule = assertRequirementsMet(OrchestratorServiceModule)

void bootstrapApiServer({
    rootModule,
    port: PORT,
    name: NAME,
    dependencies: [],
})
    .then((app) => {
        const membership = joinServiceMeshOnNode({
            service: 'orchestrator',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [orchestratorContract] as never,
        })
        ;(app.getHttpServer() as Server).once(
            'close',
            () => void membership?.stop()
        )
    })
    .catch((error: unknown) => {
        console.error('[Orchestrator] boot failed:', error)
        process.exit(5)
    })
