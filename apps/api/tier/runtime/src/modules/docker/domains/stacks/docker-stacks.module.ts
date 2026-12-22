import { createModuleContext } from '@deployer/nest-effect'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDatabaseModule } from '../../../../core/database/database.module'
import { RuntimeDb } from '../../../../core/database/runtime-db'
import { RunnersDomainModule } from '../../../runners/runners.module'
import { DockerRepositoriesModule } from '../../repositories/docker-repositories.module'

import {
    ComposeStackRuntimeAdapter,
    ComposeStackRuntimePort,
} from './compose-stack.adapter'
import { ComposeStackController } from './compose-stack.controller'
import { ComposeStackRepository } from './compose-stack.repository'
import { ComposeStackService } from './compose-stack.service'
import { ComposeStackStore } from './compose-stack.store'

/**
 * Feature-local compose stack lifecycle module.
 *
 * Wired into DockerDomainModule by the shared registration snippet (final
 * report): imports/providers/exports for this module, controller registration.
 */
export class DockerStacksModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        ProjectCoreModule,
        RuntimeDatabaseModule,
        DockerRepositoriesModule,
        RunnersDomainModule,
    ],
    controllers: [ComposeStackController],
    providers: [
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        { provide: ComposeStackStore, useClass: ComposeStackRepository.live },
        {
            provide: ComposeStackRuntimePort,
            useClass: ComposeStackRuntimeAdapter.live,
        },
        { provide: ComposeStackService, useClass: ComposeStackService.live },
    ],
    exports: [ComposeStackStore, ComposeStackRuntimePort, ComposeStackService],
}) {}
