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

import { ActivityController } from './modules/activity/controllers/activity.controller'
import { CommentsController } from './modules/comments/controllers/comments.controller'
import { ProjectTimeMachineController } from './modules/config-history/controllers/project-time-machine.controller'
import { ConfigRepoController } from './modules/config-repo/controllers/config-repo.controller'
import { DeclarativeController } from './modules/declarative/controllers/declarative.controller'
import { ProjectDomainController } from './modules/domain/controllers/project-domain.controller'
import { ServiceDomainController } from './modules/domain/controllers/service-domain.controller'
import { GroupAccessController } from './modules/group/controllers/group-access.controller'
import { GroupController } from './modules/group/controllers/group.controller'
import { ManifestController } from './modules/manifest/controllers/manifest.controller'
import { ProjectController } from './modules/project/controllers/project.controller'
import { ProjectTransferController } from './modules/project-transfer/project-transfer.controller'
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
const configHistory = auditController(
    new ProjectTimeMachineController(),
    'configHistory'
)
const group = auditController(new GroupController(), 'group')
const groupAccess = auditController(new GroupAccessController(), 'groupAccess')
const project = auditController(new ProjectController(), 'project')
const projectTransfer = auditController(
    new ProjectTransferController(),
    'projectTransfer'
)
const service = auditController(new ServiceController(), 'service')
const activity = auditController(new ActivityController(), 'activity')
const comments = auditController(new CommentsController(), 'comments')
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
    ['activity', activity],
    ['comments', comments],
    ['configHistory', configHistory],
    ['configRepo', configRepo],
    ['declarative', declarative],
    ['domain', domain],
    ['group', group],
    ['groupAccess', groupAccess],
    ['manifest', manifest],
    ['project', project],
    ['projectTransfer', projectTransfer],
    ['service', service],
])

describe('project authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        expect(
            [...audited.values(), template].flatMap((audit) => audit.undeclared)
        ).toEqual([])
    })

    it('declares on the template catalogue too', () => {
        // The catalogue gained ten G07 registry/rollout/verification procedures (25 → 35).
        expect(template.declared).toHaveLength(35)
        expect(template.delegated).toEqual([])
        expect(template.publicSurface).toEqual([])
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...audited].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['activity', 5],
            ['comments', 5],
            ['configHistory', 7],
            ['configRepo', 17],
            ['declarative', 13],
            ['domain', 13],
            ['group', 22],
            ['groupAccess', 5],
            ['manifest', 6],
            ['project', 72],
            ['projectTransfer', 6],
            ['service', 31],
        ])
    })

    it('gates every route; nothing is public except the invitation preview', () => {
        // The invitation preview is the one deliberate anonymous route: the token
        // in the URL is the credential, and the answer is limited to the project
        // name, the role and the expiry. Everything else must be gated.
        const publicSurface = [...audited.values()].flatMap(
            (audit) => audit.publicSurface
        )
        expect(
            publicSurface.filter(
                (entry) => entry.path !== 'project.previewInvitation'
            )
        ).toEqual([])
        expect(publicSurface).toHaveLength(1)
    })

    it('keeps the four caller-scoped routes deferred, each naming why', () => {
        // A list or stream has no single project id; the handler read-checks every project it can emit.
        expect(
            [...audited.values()].flatMap((audit) => audit.deferred)
        ).toEqual([
            'comments.list',
            'comments.create',
            'comments.update',
            'comments.remove',
            'comments.history',
            'configHistory.capture',
            'configHistory.list',
            'configHistory.get',
            'configHistory.diff',
            'configHistory.previewRestore',
            'configHistory.restore',
            'configHistory.restorePoints',
            'configRepo.status',
            'configRepo.plan',
            'configRepo.apply',
            'configRepo.rollback',
            'configRepo.drift',
            'configRepo.history',
            'configRepo.revisions',
            'configRepo.diff',
            'configRepo.restorePreview',
            'configRepo.restore',
            'configRepo.managed',
            'configRepo.sync',
            'configRepo.publishPreview',
            'configRepo.connections',
            'configRepo.connect',
            'configRepo.disconnect',
            'configRepo.publish',
            'domain.checkSubdomainAvailability',
            'project.list',
            'project.acceptTransfer',
            'project.declineTransfer',
            'project.streamQuery',
            'service.list',
            'service.catalog',
            'service.streamQuery',
        ])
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
