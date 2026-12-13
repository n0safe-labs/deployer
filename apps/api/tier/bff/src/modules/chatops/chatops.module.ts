import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { ReleasesModule } from '../releases/releases.module'
import { ReleasesService } from '../releases/services/releases.service'

import { ChatopsController } from './controllers/chatops.controller'
import { ChatopsWebhookController } from './controllers/chatops-webhook.controller'
import { ChatopsRepository } from './repositories/chatops.repository'
import { ChatopsJwksService } from './services/chatops-jwks.service'
import { ChatopsService } from './services/chatops.service'
import {
    ChatopsJwksPort,
    ChatopsReleasesPort,
    ChatopsStorePort,
} from './chatops.port'

/**
 * ChatOps: signed provider webhooks dispatched through the BFF releases
 * service, plus the operator admin surface.
 *
 * NOT registered in `bff.module.ts` by this bundle (the integration snippet in
 * the C09 report carries the one-line import): mounting it also needs the
 * shared raw-body middleware to retain Slack/Discord bytes. The admin
 * procedures are in the contract file, ready to compose when it lands.
 */
export class ChatopsModule extends createModuleContext(
    {
        imports: [ReleasesModule, PlatformAuditModule],
        controllers: [ChatopsController, ChatopsWebhookController],
        providers: [
            { provide: ChatopsStorePort, useClass: ChatopsRepository.live },
            { provide: ChatopsJwksPort, useClass: ChatopsJwksService.live },
            {
                provide: ChatopsReleasesPort,
                useExisting: ReleasesService,
            },
            { provide: ChatopsService, useClass: ChatopsService.live },
        ],
    },
    DatabasePort,
    PlatformAuditRepository
) {}
