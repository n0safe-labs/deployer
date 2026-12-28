import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { OnCallRepository } from './remote/on-call.repository'

import { OnCallController } from './controllers/on-call.controller'
import { OnCallService } from './services/on-call.service'

/**
 * Settings → On-call.
 *
 * The rows live in identity's notification domain, because the escalation
 * worker and this screen must resolve the same rotation. This module reaches
 * them through the remote `OnCallRepository` adapter with signed system-actor
 * claims; it does not import the shared notifications module, which would
 * register the outbox consumer and worker a second time in this process.
 */
export class OnCallModule extends createModuleContext(
    {
        controllers: [OnCallController],
        providers: [
            {
                provide: OnCallRepository,
                useClass: OnCallRepository.live,
            },
            {
                provide: OnCallService,
                useClass: OnCallService.live,
            },
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
