import { CONTAINER_LINK_RESOLVER } from '@deployer/docker'
import { createGlobalModule } from '@deployer/nest-effect'

import { DeploymentContainerLinkService } from './services/container-link.service'

/**
 * Binds the deployment-owned container link resolver where the docker module can see it.
 *
 * `DockerRepositoriesModule` builds `DockerRepository` in its OWN injector. A provider declared by
 * `DeploymentDomainModule` is invisible there: a module never sees its importer's providers, and the import runs
 * deployment → docker (never the reverse, because docker must depend on the `IContainerLinkResolver` interface only).
 * The optional injection therefore resolved to `undefined`, and every container came back `managed: false` even
 * though its `deployer.*` labels marked it as deployment-managed.
 *
 * Global is the one scope that lets docker receive the interface without importing deployment: the token is visible
 * in `DockerRepositoriesModule`'s injector, while the implementation stays owned by the deployment domain. A global
 * module still has to be registered once — `RuntimeServiceModule` imports this one — so this file is the single
 * canonical binding for both the tag and the resolver token.
 */
export const ContainerLinkModule = createGlobalModule({
    providers: [
        {
            provide: DeploymentContainerLinkService,
            useValue: DeploymentContainerLinkService.live,
        },
        {
            provide: CONTAINER_LINK_RESOLVER,
            useExisting: DeploymentContainerLinkService,
        },
    ],
    exports: [DeploymentContainerLinkService, CONTAINER_LINK_RESOLVER],
})
