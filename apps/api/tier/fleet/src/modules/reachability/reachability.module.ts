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
import {
    createModuleContext,
    EffectHost,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CertificateInventoryService } from '@deployer/shared/core/modules/domain/certificates/certificate-inventory.service'
import type { CertificateEventPublisher } from '@deployer/shared/core/modules/domain/certificates/certificate-inventory.service'
import { DomainCertificateRepository } from '@deployer/shared/core/modules/domain/certificates/domain-certificate.repository'
import type { DomainCertificateRepositoryShape } from '@deployer/shared/core/modules/domain/certificates/domain-certificate.repository'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import type { ProjectDomainRepositoryShape } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { HostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'

import { ProvidersModule } from '@/modules/providers/providers.module'

import { CertificateIssuanceController } from './controllers/certificate-issuance.controller'
import { CustomCertificatesController } from './controllers/custom-certificates.controller'
import { ReachabilityController } from './controllers/reachability.controller'
import { TlsSettingsController } from './controllers/tls-settings.controller'
import { HostnamesPort, NodeAgentPort } from './reachability.ports'
import { CertificateIssuanceService } from './services/certificate-issuance/certificate-issuance.service'
import { CertificateRenewalAttemptRepository } from './services/certificate-issuance/certificate-renewal-attempt.repository'
import {
    CERTIFICATE_RENEWAL_SWEEP,
    startCertificateRenewalSweep,
} from './services/certificate-issuance/certificate-renewal.sweep'
import { EdgeDnsService } from './services/edge-dns/edge-dns.service'
import {
    INGRESS_DNS_RECONCILER,
    startIngressDnsReconciler,
} from './services/ingress-dns-reconciler/ingress-dns-reconciler'
import { IngressEdgeService } from './services/ingress-edge/ingress-edge.service'
import {
    MESH_HEALTH_MONITOR,
    startMeshHealthMonitor,
} from './services/mesh-health-monitor'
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
    controllers: [
        ReachabilityController,
        CustomCertificatesController,
        TlsSettingsController,
        CertificateIssuanceController,
    ],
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
        // one row per host, and the daily alert sweep.
        {
            provide: DomainCertificateRepository,
            useFactory: () => new DomainCertificateRepository.live(),
        },
        {
            provide: CertificateInventoryService,
            useFactory: (
                domains: ProjectDomainRepositoryShape,
                certificates: DomainCertificateRepositoryShape,
                database: Context.Service.Shape<typeof DatabasePort>,
                publisher: CertificateEventPublisher
            ) =>
                new CertificateInventoryService.live(
                    domains,
                    certificates,
                    database,
                    publisher
                ),
            inject: [
                ProjectDomainRepository,
                DomainCertificateRepository,
                DatabasePort,
                LocalEventOutboxDispatcherService,
            ],
        },
        serviceLifecycle(CertificateInventoryService),
        // Converges lane DNS on a cadence from when the module is built; stopped with the application.
        {
            provide: INGRESS_DNS_RECONCILER,
            useFactory: startIngressDnsReconciler,
            inject: [EffectHost],
        },
        // Watches the overlay's link state and enqueues `NET-064` events on transitions.
        {
            provide: MESH_HEALTH_MONITOR,
            useFactory: startMeshHealthMonitor,
            inject: [EffectHost],
        },
        // ACME DNS-01 issuance: attempt history, reachability checklist and renewal sweep.
        {
            provide: CertificateRenewalAttemptRepository,
            useClass: CertificateRenewalAttemptRepository.live,
        },
        {
            provide: CertificateIssuanceService,
            useFactory: () => new CertificateIssuanceService.live(),
        },
        {
            provide: CERTIFICATE_RENEWAL_SWEEP,
            useFactory: startCertificateRenewalSweep,
            inject: [EffectHost],
        },
    ],
    exports: [
        // What this module's own controllers and services leave open for anyone that imports it.
        HostnamesPort,
        NodeAgentPort,
        IngressEdgeService,
        NodeReachabilityService,
    ],
}) {}
