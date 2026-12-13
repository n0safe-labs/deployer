import 'reflect-metadata'
import './relay-context'

import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { assertRequirementsMet } from '@deployer/nest-effect'

import { RelayModule } from './app.module'
import { RELAY_VERSION, RelayConfig } from './config/relay-config'
import { TunnelGateway } from './tunnel/gateway/tunnel.gateway'

import type { RelayConfigShape } from './config/relay-config'
import type { NestExpressApplication } from '@nestjs/platform-express'

async function bootstrap(): Promise<void> {
    const rootModule = assertRequirementsMet(RelayModule)
    const app = await NestFactory.create<NestExpressApplication>(rootModule)
    const config = app.get<RelayConfigShape>(RelayConfig)

    if (config.allowedOrigins.length > 0) {
        app.enableCors({
            origin: [...config.allowedOrigins],
            credentials: true,
        })
    }
    // A command envelope can be 256 KiB; the default 100 KiB body limit would
    // reject a legitimate one before oRPC could validate it.
    app.useBodyParser('json', { limit: '1mb' })
    app.enableShutdownHooks()

    await app.listen(config.port, config.host)
    app.get(TunnelGateway).attach()

    new Logger('Relay').log(
        `@deployer/relay ${RELAY_VERSION} listening on ${config.host}:${String(config.port)} (${config.mode})`
    )
}

void bootstrap().catch((error: unknown) => {
    console.error('[relay] boot failed:', error)
    process.exit(1)
})
