import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'
import { TemplateClientsPort } from '@/modules/template/template.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { ProjectsWriteService } from '../projects/services/projects-write.service'
import { TemplateService } from '../template/services/template.service'


import { OnboardingController } from './controllers/onboarding.controller'
import {
    OnboardingFactsPort,
    OnboardingGuidedPort,
    OnboardingProbesPort,
    OnboardingStorePort,
} from './onboarding.ports'
import { OnboardingFactsRepository } from './repositories/onboarding-facts.repository'
import { OnboardingStoreRepository } from './repositories/onboarding-store.repository'
import { OnboardingGuidedService } from './services/onboarding-guided.service'
import { OnboardingProbesService } from './services/onboarding-probes.service'
import { OnboardingService } from './services/onboarding.service'

/**
 * First-run excellence (D09): the guided first project, the derived
 * onboarding checklist and the post-setup health sweep.
 *
 * The BFF owns only its two progress tables; every aggregate the guide
 * creates is written by its owner (`ProjectsWriteService` for projects and
 * environments, `TemplateService.install` for the sample service) behind
 * `OnboardingGuidedPort`, and every checklist fact is read behind
 * `OnboardingFactsPort`. `ProjectReadsPort` comes from the global client
 * module, like every screen module in this tier.
 */
export class OnboardingModule extends createModuleContext(
    {
        controllers: [OnboardingController],
        providers: [
            {
                provide: TemplateClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: TemplateService, useClass: TemplateService.live },
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: ProjectsWriteService,
                useClass: ProjectsWriteService.live,
            },
            {
                provide: OnboardingStorePort,
                useClass: OnboardingStoreRepository.live,
            },
            {
                provide: OnboardingFactsPort,
                useClass: OnboardingFactsRepository.live,
            },
            {
                provide: OnboardingGuidedPort,
                useClass: OnboardingGuidedService.live,
            },
            {
                provide: OnboardingProbesPort,
                useClass: OnboardingProbesService.live,
            },
            { provide: OnboardingService, useClass: OnboardingService.live },
        ],
    },
    DatabasePort,
    ProjectsWriteService,
    ScreenReadService
) {}
