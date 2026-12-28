/**
 * Reachability Module
 *
 * Feature module providing HTTP endpoints for URL reachability checking,
 * domain DNS resolution, per-node network config, and the stack's ingress
 * lanes (the public edge through its provider + the DNS records the lanes need)
 * and the mesh view.
 *
 * The use cases are Effect services (`static readonly live`, provided with `useClass`) that yield
 * their collaborators when a method runs. Those collaborators are the shared platform services'
 * own Effect tags (`IngressLanesService`, `EdgeProviderRegistry`, `PublicEdgeService`,
 * `TraefikConfigRefresher`, …), exported by the shared modules — only the two that are not tags
 * (`NodeAgentPort` for the node door client, `HostnamesPort` for the abstract hostname class)
 * are declared here.
 */
import { nodeDoorFromEnv } from '@deployer/mesh-client'
import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CertificateInventoryService } from '@deployer/shared/core/modules/domain/certificates/certificate-inventory.service'
import type { CertificateEventPublisher } from '@deployer/shared/core/modules/domain/certificates/certificate-inventory.service'
import type { DomainCertificateRepositoryShape } from '@deployer/shared/core/modules/domain/certificates/domain-certificate.repository'
import type { ProjectDomainRepositoryShape } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { HostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { ProvidersModule } from '@/modules/providers/providers.module'

import { ReachabilityController } from './controllers/reachability.controller'
import {
    DomainCertificatesAdapter,
    ProjectDomainsAdapter,
    type DomainCertificatesAdapterShape,
    type ProjectDomainsAdapterShape,
} from './adapters/project-peer.adapters'
import { HostnamesPort, NodeAgentPort } from './reachability.ports'
import { EdgeDnsService } from './services/edge-dns/edge-dns.service'
import { IngressEdgeService } from './services/ingress-edge/ingress-edge.service'
import { NodeReachabilityService } from './services/node-reachability/node-reachability.service'

import type { Context } from 'effect'

export class ReachabilityModule extends createModuleContext({
    imports: [
        CoreReachabilityModule,
        CorePlatformIngressModule,
        ProvidersModule,
        TraefikCoreModule,
        EnvModule,
    ],
    controllers: [ReachabilityController],
    providers: [
        // The mesh view and member revocation ask this node's NEW agent over its node door; a node without one
        // answers null on every call, which the service reports as "no agent" rather than inventing a mesh.
        {
            provide: NodeAgentPort,
            useFactory: (env: EnvService) => nodeDoorFromEnv(env),
            inject: [EnvService],
        },
        // `HostnameService` is an abstract class with several providers, not a tag, so the Effect side
        // reads it through this port.
        { provide: HostnamesPort, useExisting: HostnameService },
        { provide: EdgeDnsService, useClass: EdgeDnsService.live },
        { provide: IngressEdgeService, useClass: IngressEdgeService.live },
        {
            provide: NodeReachabilityService,
            useClass: NodeReachabilityService.live,
        },
        // The certificate inventory (NET-032): a real TLS probe per verified domain,
        // one row per host, and the daily alert sweep. The sweep is driven by the
        // one-shot `certificate-inventory-refresh` worker task; no loop runs here.
        // Project owns domains and certificates, so both adapters read/write them
        // through its peer contract instead of opening project tables.
        {
            provide: ProjectDomainsAdapter,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new ProjectDomainsAdapter.live(
                    new PeerReads(services, secrets, 'svc-fleet')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: DomainCertificatesAdapter,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new DomainCertificatesAdapter.live(
                    new PeerReads(services, secrets, 'svc-fleet')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: CertificateInventoryService,
            useFactory: (
                domains: ProjectDomainsAdapterShape,
                certificates: DomainCertificatesAdapterShape,
                database: Context.Service.Shape<typeof DatabasePort>,
                publisher: CertificateEventPublisher
            ) =>
                new CertificateInventoryService.live(
                    domains as unknown as ProjectDomainRepositoryShape,
                    certificates as DomainCertificateRepositoryShape,
                    database,
                    publisher
                ),
            inject: [
                ProjectDomainsAdapter,
                DomainCertificatesAdapter,
                DatabasePort,
                LocalEventOutboxDispatcherService,
            ],
        },
    ],
    exports: [
        // What this module's own controllers and services leave open for anyone that imports it.
        HostnamesPort,
        NodeAgentPort,
        IngressEdgeService,
        CertificateInventoryService,
        EdgeDnsService,
        NodeReachabilityService,
    ],
}) {}
