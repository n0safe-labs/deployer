import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { ServiceClientModule } from '@deployer/shared/server'

import { ConfigHistoryModule } from '@/modules/config-history/config-history.module'
import { ProjectDomainModule } from '@/modules/project/project.module'
import { ServiceDomainModule } from '@/modules/service/service.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateController } from './controllers/template.controller'
import { TemplateStore } from './repositories/template.repository'
import { TemplateCatalogueSeeder } from './services/template-catalogue/template-catalogue.seeder'
import { TemplateRegistryService } from './services/template-registry/template-registry.service'
import { TemplateService } from './services/template/template.service'

/**
 * Templates (FEAT-001) and the catalogue seeder (FEAT-002).
 *
 * The module owns only its own providers; the project/service use cases it
 * installs through come from the modules it imports (`ProjectDomainModule`,
 * `ServiceDomainModule`), which is what makes an install create the same rows a
 * manual create would.
 */
export class TemplateDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            ProjectCoreModule,
            ServiceClientModule.forRoot(),
            ConfigHistoryModule,
            ProjectDomainModule,
            ServiceDomainModule,
        ],
        controllers: [TemplateController],
        providers: [
            effectHostProvider(),
            { provide: TemplateStore, useValue: TemplateStore.live },
            { provide: TemplateService, useValue: TemplateService.live },
            {
                provide: TemplateRegistryService,
                useClass: TemplateRegistryService.live,
            },
            {
                provide: TemplateCatalogueSeeder,
                useValue: TemplateCatalogueSeeder.live,
            },
            serviceLifecycle(TemplateCatalogueSeeder),
        ],
        exports: [],
    },
    DatabasePort
) {}
