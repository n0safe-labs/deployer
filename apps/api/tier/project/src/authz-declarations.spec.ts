import { describe, expect, it } from 'vitest'

import {
    auditController,
    controllerDeclarations,
    type AccessAudit,
} from '@deployer/nest-effect'
import { projectServiceContract } from '@deployer/project-contracts'
import {
    readDeclarationViolations,
    requiredPermissions,
} from '@deployer/shared/core/authz/declaration-rules'

import { ConfigRepoController } from './modules/config-repo/controllers/config-repo.controller'
import { DeclarativeController } from './modules/declarative/controllers/declarative.controller'
import { ProjectDomainController } from './modules/domain/controllers/project-domain.controller'
import { ServiceDomainController } from './modules/domain/controllers/service-domain.controller'
import { GroupAccessController } from './modules/group/controllers/group-access.controller'
import { GroupController } from './modules/group/controllers/group.controller'
import { ManifestController } from './modules/manifest/controllers/manifest.controller'
import { ProjectController } from './modules/project/controllers/project.controller'
import { ProjectTransferController } from './modules/project-transfer/project-transfer.controller'
import { WorkloadConfigController } from './modules/project/controllers/workload-config.controller'
import { ServiceController } from './modules/service/controllers/service.controller'
import { TemplateController } from './modules/template/controllers/template.controller'

/**
 * Every procedure this service exposes declares what it requires (`AUTHZ-012`, `SEC-064`).
 *
 * The declarations moved out of `@deployer/project-contracts` and into the controllers; this walks the controllers the
 * service mounts and fails when one is added without a declaration. The permission each one names is covered by the
 * catalog's own tests; the audit here is about the *presence* of a decision, which is what a new route silently drops.
 */

const configRepo = auditController(new ConfigRepoController(), 'configRepo')
const group = auditController(new GroupController(), 'group')
const groupAccess = auditController(new GroupAccessController(), 'groupAccess')
const project = auditController(new ProjectController(), 'project')
const workloadConfig = auditController(
    new WorkloadConfigController(),
    'workloadConfig'
)
const projectTransfer = auditController(
    new ProjectTransferController(),
    'projectTransfer'
)
const service = auditController(new ServiceController(), 'service')
const declarative = auditController(new DeclarativeController(), 'declarative')
const manifest = auditController(new ManifestController(), 'manifest')
// The template catalogue is served from `@deployer/bff-contracts`, so it is not a key of `projectServiceContract`; it is
// still this service's surface and must declare like the rest.
const template = auditController(new TemplateController(), 'template')
const domain: AccessAudit = (() => {
    const audits = [
        auditController(new ProjectDomainController(), 'domain'),
        auditController(new ServiceDomainController(), 'domain'),
    ]
    return {
        declared: audits.flatMap((audit) => audit.declared),
        undeclared: audits.flatMap((audit) => audit.undeclared),
        ambiguous: audits.flatMap((audit) => audit.ambiguous),
        publicSurface: audits.flatMap((audit) => audit.publicSurface),
        deferred: audits.flatMap((audit) => audit.deferred),
        delegated: audits.flatMap((audit) => audit.delegated),
    }
})()

const audited = new Map<string, AccessAudit>([
    ['configRepo', configRepo],
    ['declarative', declarative],
    ['domain', domain],
    ['group', group],
    ['groupAccess', groupAccess],
    ['manifest', manifest],
    ['project', project],
    ['projectTransfer', projectTransfer],
    ['service', service],
    ['workloadConfig', workloadConfig],
])

describe('project authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        expect(
            [...audited.values(), template].flatMap((audit) => audit.undeclared)
        ).toEqual([])
    })

    it('declares on the template catalogue too', () => {
        // The catalogue gained three versioning/registry procedures (18 → 21).
        expect(template.declared).toHaveLength(21)
        expect(template.delegated).toEqual([])
        expect(template.publicSurface).toEqual([])
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...audited].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['configRepo', 13],
            ['declarative', 13],
            ['domain', 13],
            ['group', 21],
            ['groupAccess', 5],
            ['manifest', 6],
            ['project', 61],
            ['projectTransfer', 6],
            ['service', 27],
            ['workloadConfig', 1],
        ])
    })

    it('gates every route; nothing is public', () => {
        expect(
            [...audited.values()].flatMap((audit) => audit.publicSurface)
        ).toEqual([])
    })

    it('keeps no deferred routes: caller-scoped routes are self-checked and name why', () => {
        // A list, stream, revision lookup, or project-wide config route has no single project id at declaration time.
        // It declares `accessSelf` with a reason; the service still checks membership/operator access.
        expect(
            [...audited.values(), template].flatMap((audit) => audit.deferred)
        ).toEqual([])
    })

    it('names a reason on every deferred, self, public, and delegated declaration', () => {
        const controllers = [
            new ConfigRepoController(),
            new DeclarativeController(),
            new ProjectDomainController(),
            new ServiceDomainController(),
            new GroupAccessController(),
            new GroupController(),
            new ManifestController(),
            new ProjectController(),
            new ProjectTransferController(),
            new WorkloadConfigController(),
            new ServiceController(),
            new TemplateController(),
        ]
        const declarations = controllers.flatMap((controller) =>
            controllerDeclarations(controller, '')
        )
        const reasons = declarations.flatMap(({ descriptor }) =>
            descriptor.kind === 'required' ? [] : [descriptor.reason]
        )
        const selfReasons = declarations.flatMap(({ descriptor }) =>
            descriptor.kind === 'self' ? [descriptor.reason] : []
        )
        expect(reasons.every((reason) => reason.trim().length > 0)).toBe(
            true
        )
        expect(selfReasons.length).toBeGreaterThan(0)
    })

    it('gates a preview of a destructive action as a read', () => {
        // `deletionImpact` reports what removing a service would touch; requiring `service:delete` would gate a read
        // behind a write.
        expect(
            readDeclarationViolations(
                requiredPermissions(
                    controllerDeclarations(new ServiceController(), 'service')
                )
            )
        ).toEqual([])
    })

    it('accounts for every namespace the service binds', () => {
        // `projectTransfer` is served by this service and kept out of the shared
        // project barrel; every namespace it binds has an audited controller.
        expect([...audited.keys()].sort()).toEqual(
            [...Object.keys(projectServiceContract), 'projectTransfer'].sort()
        )
    })
})
