import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { CoreEdgeModule } from '@deployer/shared/core/modules/edge/edge.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { PLATFORM_WEB_INTERNAL_PORT } from '@deployer/shared/core/modules/platform-ingress/services/platform-names'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { createStatusPageCustomDomainAcmeAdapter } from '../acme-http01/status-page-custom-domain.adapter'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'

import { StatusDomainsController } from './controllers/status-domains.controller'
import { StatusDomainsRoutingController } from './controllers/status-domains-routing.controller'
import { StatusDomainRepository } from './repositories/status-domains.repository'
import { StatusDomainResolver } from './services/status-domains.resolver'
import { StatusDomainRoutePublisher } from './services/status-domains.route-publisher'
import { StatusDomainsService } from './services/status-domains.service'
import {
    AcmeCertificateSolverPort,
    DomainResolverPort,
    StatusDomainRepositoryPort,
    StatusDomainRoutePort,
} from './status-domains.port'

function webPortFromEnv(env: EnvService): number {
    const raw = String(env.get('NEXT_PUBLIC_APP_PORT') ?? '').trim()
    const parsed = Number(raw)
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535
        ? parsed
        : PLATFORM_WEB_INTERNAL_PORT
}

/**
 * Status-page custom domains, DNS ownership verification, TLS metadata,
 * route/TLS-lane publication and renewal/rollback (H10 feature 4 + I03
 * feature 1).
 *
 * The module owns `status_page_custom_domains`, the append-only
 * `status_page_domain_verifications` ledger, the route binding table and the
 * certificate metadata version history over the shared DatabasePort.
 * `ProjectReadsPort` is provided globally by ServiceClientsModule so the
 * service proves root ownership exactly like the status-page module. The live
 * DNS resolver uses `node:dns/promises` with a bounded timeout. The ACME solver
 * is the H09 HTTP-01 adapter over the fleet order API (caller credentials and
 * idempotency key `status-page-domain:<domainId>`); manual PEM install remains
 * the fallback. The route publisher resolves the public lane, edge TLS mode and
 * platform web target and persists an honest published/refused binding.
 * PlatformAuditModule supplies the quiet platform audit writer.
 */
export class StatusDomainsModule extends createModuleContext(
    {
        imports: [
            PlatformAuditModule,
            EnvModule,
            CorePlatformIngressModule,
            CoreEdgeModule,
        ],
        controllers: [StatusDomainsController, StatusDomainsRoutingController],
        providers: [
            {
                provide: StatusDomainRepositoryPort,
                useClass: StatusDomainRepository.live,
            },
            {
                provide: DomainResolverPort,
                useClass: StatusDomainResolver.live,
            },
            {
                provide: AcmeCertificateSolverPort,
                inject: [ServiceClientRegistry],
                useFactory: (clients: ServiceClientRegistry) =>
                    createStatusPageCustomDomainAcmeAdapter(clients),
            },
            {
                provide: StatusDomainRoutePort,
                inject: [EnvService],
                useFactory: (env: EnvService) =>
                    new StatusDomainRoutePublisher.live({
                        webPort: webPortFromEnv(env),
                    }),
            },
            {
                provide: StatusDomainsService,
                useClass: StatusDomainsService.live,
            },
        ],
        exports: [StatusDomainsService],
    },
    DatabasePort
) {}
