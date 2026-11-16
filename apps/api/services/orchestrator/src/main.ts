import 'reflect-metadata'

import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { OrchestratorAppModule } from './app.module'
import { OrchestratorService } from './orchestrator.service'

/**
 * The orchestrator is the first app on a node and the one that decides what else
 * may start. It is deliberately NOT built on `bootstrapApiServer`: it has no
 * database, no auth and no oRPC surface, because its callers are container
 * entrypoints asking a yes/no question before those things exist.
 */
const PORT = Number(process.env.ORCHESTRATOR_PORT ?? 3100)

async function main(): Promise<void> {
    const app = await NestFactory.create(OrchestratorAppModule, {
        logger: ['error', 'warn', 'log'],
    })
    const status = app.get(OrchestratorService).status()
    await app.listen(PORT, '0.0.0.0')
    new Logger('Orchestrator').log(
        `listening on :${String(PORT)} — mode=${status.mode} phase=${status.phase} setup=${status.setupState}`
    )
}

void main().catch((error: unknown) => {
    // Exit 5 is the documented "dependency unavailable" code: a boot authority
    // that cannot decide must not leave the node half-started.
    console.error('[Orchestrator] boot failed:', error)
    process.exit(5)
})
