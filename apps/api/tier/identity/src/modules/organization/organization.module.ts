import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ApprovalDomainModule } from '@identity/modules/approval/approval.module'
import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { EmailOutboxService } from '@identity/modules/role/invitations/email/email-outbox.service'
import { RoleDomainModule } from '@identity/modules/role/role.module'
import { ServiceAccountController } from '@identity/modules/service-account/service-account.controller'
import { ServiceAccountRepository } from '@identity/modules/service-account/service-account.repository'
import { ServiceAccountService } from '@identity/modules/service-account/service-account.service'
import { StepUpDomainModule } from '@identity/modules/step-up/step-up.module'

import { OrganizationInvitationController } from './controllers/organization-invitation.controller'
import { OrganizationMemberController } from './controllers/organization-member.controller'
import { OrganizationRoleBindingController } from './controllers/organization-role-binding.controller'
import { OrganizationController } from './controllers/organization.controller'
import { OrganizationBootstrap } from './organization-bootstrap'
import { OrganizationInvitationRepository } from './repositories/organization-invitation.repository'
import { OrganizationRoleBindingRepository } from './repositories/organization-role-binding.repository'
import { OrganizationRepository } from './repositories/organization.repository'
import { OrganizationEmailService } from './services/organization-email.service'
import { OrganizationInvitationService } from './services/organization-invitation.service'
import { OrganizationRoleBindingService } from './services/organization-role-binding.service'
import { OrganizationService } from './services/organization.service'

/**
 * Tenancy: organizations, membership, and the active-organization switch.
 *
 * `RoleDomainModule` is imported for the email outbox: organization invitations reuse
 * the same durable queue as platform invitations instead of starting a second SMTP
 * path. The invitation service is a separate Effect service because its rules and
 * failure modes (token lifecycle) are distinct from organization administration.
 */
export class OrganizationDomainModule extends createModuleContext(
    {
        controllers: [
            OrganizationController,
            OrganizationMemberController,
            OrganizationInvitationController,
            OrganizationRoleBindingController,
            ServiceAccountController,
        ],
        imports: [
            ApprovalDomainModule,
            AuditDomainModule,
            StepUpDomainModule,
            RoleDomainModule,
        ],
        exports: [
            OrganizationService,
            OrganizationInvitationService,
            OrganizationRoleBindingService,
            OrganizationRepository,
            OrganizationInvitationRepository,
            OrganizationRoleBindingRepository,
            OrganizationEmailService,
            ServiceAccountService,
            ServiceAccountRepository,
        ],
        providers: [
            {
                provide: OrganizationRepository,
                useClass: OrganizationRepository.live,
            },
            {
                provide: OrganizationInvitationRepository,
                useClass: OrganizationInvitationRepository.live,
            },
            {
                provide: OrganizationRoleBindingRepository,
                useClass: OrganizationRoleBindingRepository.live,
            },
            {
                provide: OrganizationService,
                useClass: OrganizationService.live,
            },
            {
                provide: OrganizationInvitationService,
                useClass: OrganizationInvitationService.live,
            },
            {
                provide: OrganizationRoleBindingService,
                useClass: OrganizationRoleBindingService.live,
            },
            {
                provide: ServiceAccountRepository,
                useClass: ServiceAccountRepository.live,
            },
            {
                provide: ServiceAccountService,
                useClass: ServiceAccountService.live,
            },
            {
                provide: OrganizationEmailService,
                useFactory: (outbox: EmailOutboxService['Service']) =>
                    new OrganizationEmailService.live(outbox),
                inject: [EmailOutboxService],
            },
            {
                provide: OrganizationBootstrap,
                useClass: OrganizationBootstrap.live,
            },
            serviceLifecycle(OrganizationBootstrap),
        ],
    },
    DatabasePort
) {}
