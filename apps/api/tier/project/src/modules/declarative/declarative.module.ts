import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { ConfigRepoModule } from '@/modules/config-repo/config-repo.module'
import { GroupStore } from '@/modules/group/repositories/group.repository'
import { ReleasePolicyRepository } from '@/modules/manifest/repositories/release-policy.repository'
import { ManifestService } from '@/modules/manifest/services/manifest.service'
import { ReleasePolicyService } from '@/modules/manifest/services/release-policy.service'
import { ProjectDomainModule } from '@/modules/project/project.module'
import { ServiceDomainModule } from '@/modules/service/service.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { DeclarativeController } from './controllers/declarative.controller'
import {
    DeclarativePlanRepository,
    DeclarativePlanRepositoryImpl,
} from './repositories/declarative-plan.repository'
import { EnvironmentMatrixRepository } from './repositories/environment-matrix.repository'
import { SecretReferenceRepository } from './repositories/secret-reference.repository'
import { DeclarativeEnvironmentService } from './services/declarative-environment.service'
import { DeclarativeMatrixService } from './services/declarative-matrix.service'
import { DeclarativePlanService } from './services/declarative-plan.service'
import { DeclarativeSecretService } from './services/declarative-secret.service'

/**
 * Declarative config (`@deployer/project-contracts` declarative): plan/apply/
 * drift/history over the manifest module, the `secret://` registry, the
 * environment matrix, and environment clone/pause.
 *
 * Wiring mirrors `ManifestDomainModule`: the same imported domain modules,
 * and `ManifestService` provided here by the same `useValue: …live`
 * mechanism — `ManifestDomainModule` does not export it, and the plan
 * service's methods yield it, so this module's context must carry it (with
 * the `GroupStore`/`ReleasePolicy*` collaborators `ManifestService` itself
 * yields) exactly as the manifest module's does.
 */
export class DeclarativeDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            ProjectCoreModule,
            ProjectDomainModule,
            ServiceDomainModule,
            ConfigRepoModule,
        ],
        controllers: [DeclarativeController],
        providers: [
            effectHostProvider(),
            { provide: GroupStore, useValue: GroupStore.live },
            { provide: ManifestService, useValue: ManifestService.live },
            {
                provide: ReleasePolicyRepository,
                useValue: ReleasePolicyRepository.live,
            },
            {
                provide: ReleasePolicyService,
                useValue: ReleasePolicyService.live,
            },
            {
                provide: DeclarativePlanRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new DeclarativePlanRepositoryImpl(
                        new PeerReads(services, secrets, 'svc-project')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: SecretReferenceRepository,
                useValue: SecretReferenceRepository.live,
            },
            {
                provide: EnvironmentMatrixRepository,
                useValue: EnvironmentMatrixRepository.live,
            },
            {
                provide: DeclarativePlanService,
                useValue: DeclarativePlanService.live,
            },
            {
                provide: DeclarativeSecretService,
                useValue: DeclarativeSecretService.live,
            },
            {
                provide: DeclarativeMatrixService,
                useValue: DeclarativeMatrixService.live,
            },
            {
                provide: DeclarativeEnvironmentService,
                useValue: DeclarativeEnvironmentService.live,
            },
        ],
        exports: [],
    },
    DatabasePort,
    GroupStore
) {}
