import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { createStatusPageCustomDomainAcmeAdapter } from '../acme-http01/status-page-custom-domain.adapter'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'

import { StatusDomainsController } from './controllers/status-domains.controller'
import { StatusDomainRepository } from './repositories/status-domains.repository'
import { StatusDomainResolver } from './services/status-domains.resolver'
import { StatusDomainsService } from './services/status-domains.service'
import {
    AcmeCertificateSolverPort,
    DomainResolverPort,
    StatusDomainRepositoryPort,
} from './status-domains.port'

/**
 * Status-page custom domains, DNS ownership verification and TLS metadata
 * (H10 feature 4).
 *
 * The module owns `status_page_custom_domains` and the append-only
 * `status_page_domain_verifications` ledger over the shared DatabasePort.
 * `ProjectReadsPort` is provided globally by ServiceClientsModule so the
 * service proves root ownership exactly like the status-page module. The live
 * DNS resolver uses `node:dns/promises` with a bounded timeout. The default
 * ACME solver binding deliberately answers `unavailable` (H09 owns the
 * HTTP-01 challenge solver); manual PEM install remains the working path.
 * PlatformAuditModule supplies the quiet platform audit writer.
 */
export class StatusDomainsModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [StatusDomainsController],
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
                provide: StatusDomainsService,
                useClass: StatusDomainsService.live,
            },
        ],
        exports: [StatusDomainsService],
    },
    DatabasePort
) {}
