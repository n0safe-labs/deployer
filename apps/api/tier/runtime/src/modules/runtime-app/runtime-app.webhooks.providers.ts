import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { serviceLifecycle } from '@deployer/nest-effect'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppWebhookPublicController } from './runtime-app.webhooks.public.controller'
import { RuntimeAppWebhooksController } from './runtime-app.webhooks.controller'
import {
    RuntimeAppWebhookForwardPort,
    liveRuntimeAppWebhookForwardPort,
} from './runtime-app.webhooks.forward'
import { RuntimeAppWebhooksRepository } from './runtime-app.webhooks.repository'
import { RuntimeAppWebhooksService } from './runtime-app.webhooks.service'
import {
    RuntimeAppWebhookOutboundWorker,
    WebhookOutboundTransport,
} from './runtime-app.webhooks.worker'

export const RUNTIME_APP_WEBHOOK_CONTROLLERS = [RuntimeAppWebhooksController]

export const RUNTIME_APP_WEBHOOK_PUBLIC_CONTROLLERS = [
    RuntimeAppWebhookPublicController,
]

const databaseInject = [GlobalDatabaseService]
const dockerEngineInject = [DockerEngine]

export const RUNTIME_APP_WEBHOOK_PROVIDERS = [
    {
        provide: RuntimeAppWebhooksRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppWebhooksRepository.live(database),
        inject: databaseInject,
    },
    {
        provide: RuntimeAppWebhookForwardPort,
        useFactory: (docker: DockerEngineShape) =>
            liveRuntimeAppWebhookForwardPort({ docker }),
        inject: dockerEngineInject,
    },
    {
        provide: RuntimeAppWebhooksService,
        useClass: RuntimeAppWebhooksService.live,
    },
    {
        provide: WebhookOutboundTransport,
        useClass: WebhookOutboundTransport.live,
    },
    {
        provide: RuntimeAppWebhookOutboundWorker,
        useClass: RuntimeAppWebhookOutboundWorker.live,
    },
    serviceLifecycle(RuntimeAppWebhookOutboundWorker),
] as const
