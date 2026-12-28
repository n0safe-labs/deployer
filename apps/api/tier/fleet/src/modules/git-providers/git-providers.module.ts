import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreEdgeModule } from '@deployer/shared/core/modules/edge/edge.module'
import { GitHubModule } from '@deployer/shared/core/modules/git/github/github.module'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { PublicAccessPointService } from '@deployer/shared/core/modules/reachability/services/public-access-point.service'

import { FleetDb } from '@/core/database/fleet-db'
import { GitHub } from '@/core/ports/github.port'
import { PublicAccessPoint } from '@/core/ports/public-access-point.port'

import { GitProviderConnectionsController } from './controllers/git-provider-connections.controller'
import { GitProviderConnectionsStore } from './repositories/git-provider-connections.repository'
import { GitProviderClientRegistry } from './services/git-provider-client/git-provider-client.registry'
import { GitProviderConnectionsService } from './services/git-provider-connections/git-provider-connections.service'
import { GitProviderSignatureService } from './services/git-provider-signature/git-provider-signature.service'

/**
 * C06 — git providers, pull-request previews and status checks.
 *
 * The connection vertical lives here: the store (the only place that mirrors
 * the legacy provider-app rows), the provider client registry (one HTTP
 * adapter per provider), the signature service the webhook ingress uses, and
 * the connections use case. The preview lifecycle owns its own module and
 * imports what it needs from here.
 *
 * `GitHubModule` supplies the shared App client the GitHub adapter mints
 * installation tokens with; `CoreReachabilityModule` supplies the node's public
 * access point (which is the URL a webhook registration points at) and yields
 * the edge/ingress services it re-checks through. All are imported, never
 * re-provided.
 */
export class GitProvidersModule extends createModuleContext({
    imports: [
        GlobalDatabaseModule,
        GitHubModule,
        CoreReachabilityModule,
        CorePlatformIngressModule,
        CoreEdgeModule,
    ],
    controllers: [GitProviderConnectionsController],
    providers: [
        { provide: FleetDb, useExisting: DatabasePort },
        { provide: GitHub, useExisting: GitHubService },
        {
            provide: PublicAccessPoint,
            useExisting: PublicAccessPointService,
        },
        {
            provide: GitProviderConnectionsStore,
            useClass: GitProviderConnectionsStore.live,
        },
        {
            provide: GitProviderClientRegistry,
            // `fetch` is the constructor default; a spec passes a fake.
            useFactory: () => new GitProviderClientRegistry.live(),
        },
        {
            provide: GitProviderConnectionsService,
            useClass: GitProviderConnectionsService.live,
        },
        {
            provide: GitProviderSignatureService,
            useClass: GitProviderSignatureService.live,
        },
    ],
    exports: [
        GitProviderConnectionsStore,
        GitProviderClientRegistry,
        GitProviderSignatureService,
        GitProviderConnectionsService,
    ],
}) {}
