import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { ReleaseGateController } from './release-gate.controller'
import { ReleaseGateRepository } from './release-gate.repository'
import { ReleaseGateService } from './release-gate.service'
import { SmokeHttpTransport } from './transports/http-smoke.adapter'
import { SmokeScriptAdapter } from './transports/script-smoke.adapter'
import { SmokeTcpProbe } from './transports/tcp-smoke.adapter'

/**
 * Verify-before-flip smoke gate feature module.
 *
 * Owns the persisted gate runs, the real transport/script adapters and the
 * controller; the workflow/runner integration imports this module and yields
 * `ReleaseGateService.assertGatePassed(deploymentId)` before any weight flip.
 */
export class ReleaseGateModule extends createModuleContext({
    imports: [DatabaseModule, ProjectCoreModule, CoreDockerModule],
    controllers: [ReleaseGateController],
    providers: [
        {
            provide: ReleaseGateRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new ReleaseGateRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: SmokeHttpTransport,
            useClass: SmokeHttpTransport.live,
        },
        {
            provide: SmokeTcpProbe,
            useClass: SmokeTcpProbe.live,
        },
        {
            provide: SmokeScriptAdapter,
            useClass: SmokeScriptAdapter.live,
        },
        {
            provide: ReleaseGateService,
            useClass: ReleaseGateService.live,
        },
    ],
    exports: [
        ReleaseGateService,
        ReleaseGateRepository,
        SmokeHttpTransport,
        SmokeTcpProbe,
        SmokeScriptAdapter,
    ],
}) {}
