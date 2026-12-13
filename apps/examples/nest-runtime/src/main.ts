import 'reflect-metadata'

import { NestFactory } from '@nestjs/core'

import { UnixTransport } from '@deployer/effect-unix'
import type { UnixTransportShape } from '@deployer/effect-unix'
import { assertRequirementsMet } from '@deployer/nest-effect'

import { AppModule } from './app.module'

async function bootstrap(): Promise<void> {
    const app = await NestFactory.create(assertRequirementsMet(AppModule))

    // No listen(): the Unix transport is the server. app.init() builds the
    // graph and runs lifecycle/bootstrap hooks, which bind the socket.
    await app.init()

    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
        process.once(signal, () => {
            // close triggers the serviceLifecycle destroy hook, which closes
            // and drains the transport.
            void app.close()
        })
    }

    const transport = app.get<UnixTransportShape>(UnixTransport)
    console.log(
        `@deployer/example-nest-runtime listening on unix socket ${transport.socketPath}`
    )
}

void bootstrap().catch((error: unknown) => {
    console.error('[example-nest-runtime] boot failed:', error)
    process.exit(1)
})
