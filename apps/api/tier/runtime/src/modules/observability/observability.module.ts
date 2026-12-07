import { createModuleContext } from '@deployer/nest-effect'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { DeploymentDomainModule } from '../deployment/deployment.module'
import { DeploymentRepositoryPort } from '../deployment/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'

import { ObservabilityController } from './controllers/observability.controller'
import { ObservabilityScrapeService } from './services/observability-scrape.service'

/**
 * The per-service scrape descriptor a Prometheus/VM job reads.
 *
 * It reads through the deployment module's saved-service seed (the same read the deploy
 * path uses) and binds the repository as a port, so the scrape answer cannot drift from
 * the configuration a deployment would run.
 */
export class ObservabilityModule extends createModuleContext({
    imports: [ProjectCoreModule, DeploymentDomainModule],
    controllers: [ObservabilityController],
    providers: [
        {
            provide: DeploymentRepositoryPort,
            useExisting: DeploymentRepository,
        },
        {
            provide: ObservabilityScrapeService,
            useClass: ObservabilityScrapeService.live,
        },
    ],
}) {}
