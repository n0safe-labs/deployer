import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { SetupController } from './domains/setup/controllers/setup.controller'
import { ConsoleControlController } from './modules/console/controllers/console-control.controller'
import { OrchestrationController } from './modules/dashboard/controllers/orchestration.controller'
import { AnalyticsDelegationController } from './modules/delegation/generated/analytics.delegation'
import { ApiKeyDelegationController } from './modules/delegation/generated/apiKey.delegation'
import { ConfigRepoDelegationController } from './modules/delegation/generated/configRepo.delegation'
import { InvitationDelegationController } from './modules/delegation/generated/invitation.delegation'
import { ManifestDelegationController } from './modules/delegation/generated/manifest.delegation'
import { PreviewsDelegationController } from './modules/delegation/generated/previews.delegation'
import { ApprovalDelegationController } from './modules/delegation/generated/approval.delegation'
import { AuditDelegationController } from './modules/delegation/generated/audit.delegation'
import { ClusterDelegationController } from './modules/delegation/generated/cluster.delegation'
import { DatabaseDelegationController } from './modules/delegation/generated/database.delegation'
import { DeploymentDelegationController } from './modules/delegation/generated/deployment.delegation'
import { DockerDelegationController } from './modules/delegation/generated/docker.delegation'
import { DomainDelegationController } from './modules/delegation/generated/domain.delegation'
import { HealthDelegationController } from './modules/delegation/generated/health.delegation'
import { MeshDelegationController } from './modules/delegation/generated/mesh.delegation'
import { NodesDelegationController } from './modules/delegation/generated/nodes.delegation'
import { PlatformDelegationController } from './modules/delegation/generated/platform.delegation'
import { ProjectDelegationController } from './modules/delegation/generated/project.delegation'
import { ProviderSchemaDelegationController } from './modules/delegation/generated/providerSchema.delegation'
import { ProvidersDelegationController } from './modules/delegation/generated/providers.delegation'
import { PushDelegationController } from './modules/delegation/generated/push.delegation'
import { ReachabilityDelegationController } from './modules/delegation/generated/reachability.delegation'
import { RoleDelegationController } from './modules/delegation/generated/role.delegation'
import { SecretsDelegationController } from './modules/delegation/generated/secrets.delegation'
import { ServiceDelegationController } from './modules/delegation/generated/service.delegation'
import { ServicePreviewTopologyDelegationController } from './modules/delegation/generated/servicePreviewTopology.delegation'
import { StepUpDelegationController } from './modules/delegation/generated/stepUp.delegation'
import { TemplateDelegationController } from './modules/delegation/generated/template.delegation'
import { UserDelegationController } from './modules/delegation/generated/user.delegation'

/**
 * The BFF's screens declare their access in the controller (`AUTHZ-012`, `SEC-064`).
 *
 * The BFF owns no data, so most of its procedures DEFER the decision to the service that does: a screen fans out to
 * several services and each one scopes its own answer. The setup surface and the fallback console's state are the two
 * deliberate public routes, and they say why.
 */
describe('bff authz declarations', () => {
    const audits = [
        auditController(new SetupController(), 'setup'),
        auditController(new ConsoleControlController(), 'console'),
        auditController(new OrchestrationController(), 'orchestration'),
    ]
    const declared = audits.flatMap((audit) => audit.declared)
    const undeclared = audits.flatMap((audit) => audit.undeclared)
    const publicSurface = audits.flatMap((audit) => audit.publicSurface)
    const delegated = audits.flatMap((audit) => audit.delegated)

    it('declares access on every procedure it mounts', () => {
        expect(undeclared).toEqual([])
        expect(declared).toHaveLength(23)
    })

    it('keeps the public surface to the setup wizard and the stopped-web fallback', () => {
        expect(
            publicSurface.filter((entry) => entry.path.startsWith('setup.'))
        ).toHaveLength(11) // + setup.getPreflight: public, but gated by SetupClaimService
        expect(
            publicSurface.filter((entry) => !entry.path.startsWith('setup.'))
        ).toEqual([
            {
                path: 'console.webState',
                reason: 'the fallback console must render while the web app is stopped and no session is available',
            },
        ])
    })

    it('defers every composed screen to the service that owns the data', () => {
        expect(delegated).toHaveLength(11)
        expect(
            delegated.every(
                (entry) =>
                    entry.path.startsWith('console.') ||
                    entry.path.startsWith('orchestration.')
            )
        ).toBe(true)
    })
})

/**
 * The generated delegation layer is a typed client call per procedure: the callee enforces. The generator emits
 * `accessDelegated(...)`, so a regenerated file cannot silently go back to an empty middleware chain.
 */
describe('bff generated delegation declares access', () => {
    const controllers = [
        new AnalyticsDelegationController(),
        new ApiKeyDelegationController(),
        new ApprovalDelegationController(),
        new AuditDelegationController(),
        new ClusterDelegationController(),
        new ConfigRepoDelegationController(),
        new DatabaseDelegationController(),
        new DeploymentDelegationController(),
        new DockerDelegationController(),
        new DomainDelegationController(),
        new HealthDelegationController(),
        new InvitationDelegationController(),
        new ManifestDelegationController(),
        new MeshDelegationController(),
        new NodesDelegationController(),
        new PlatformDelegationController(),
        new PreviewsDelegationController(),
        new ProjectDelegationController(),
        new ProviderSchemaDelegationController(),
        new ProvidersDelegationController(),
        new PushDelegationController(),
        new ReachabilityDelegationController(),
        new RoleDelegationController(),
        new SecretsDelegationController(),
        new ServiceDelegationController(),
        new ServicePreviewTopologyDelegationController(),
        new StepUpDelegationController(),
        new TemplateDelegationController(),
        new UserDelegationController(),
    ]
    const audits = controllers.map((controller) =>
        auditController(controller, controller.constructor.name)
    )

    it('leaves no generated procedure undeclared', () => {
        expect(audits.flatMap((audit) => audit.undeclared)).toEqual([])
        expect(audits.flatMap((audit) => audit.declared)).toHaveLength(467)
    })

    it('marks every generated procedure delegated, never public', () => {
        expect(audits.flatMap((audit) => audit.publicSurface)).toEqual([])
        expect(audits.flatMap((audit) => audit.delegated)).toHaveLength(467)
    })
})
