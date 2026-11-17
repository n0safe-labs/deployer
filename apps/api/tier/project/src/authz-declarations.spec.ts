import { describe, expect, it } from 'vitest'

import { auditController, type AccessAudit } from '@deployer/nest-effect'
import { projectServiceContract } from '@deployer/project-contracts'

import { ConfigRepoController } from './modules/config-repo/controllers/config-repo.controller'
import { ProjectController } from './modules/project/controllers/project.controller'
import { ProjectDomainController } from './modules/domain/controllers/project-domain.controller'
import { ServiceDomainController } from './modules/domain/controllers/service-domain.controller'
import { ManifestController } from './modules/manifest/controllers/manifest.controller'
import { ServiceController } from './modules/service/controllers/service.controller'

/**
 * Every procedure this service exposes declares what it requires (`AUTHZ-012`, `SEC-064`).
 *
 * The declarations moved out of `@deployer/project-contracts` and into the controllers; this walks the controllers the
 * service mounts and fails when one is added without a declaration. The permission each one names is covered by the
 * catalog's own tests; the audit here is about the *presence* of a decision, which is what a new route silently drops.
 */

const configRepo = auditController(new ConfigRepoController(), 'configRepo')
const project = auditController(new ProjectController(), 'project')
const service = auditController(new ServiceController(), 'service')
const manifest = auditController(new ManifestController(), 'manifest')
const domain: AccessAudit = (() => {
    const audits = [
        auditController(new ProjectDomainController(), 'domain'),
        auditController(new ServiceDomainController(), 'domain'),
    ]
    return {
        declared: audits.flatMap((audit) => audit.declared),
        undeclared: audits.flatMap((audit) => audit.undeclared),
        publicSurface: audits.flatMap((audit) => audit.publicSurface),
        deferred: audits.flatMap((audit) => audit.deferred),
        delegated: audits.flatMap((audit) => audit.delegated),
    }
})()

const audited = new Map<string, AccessAudit>([
    ['configRepo', configRepo],
    ['domain', domain],
    ['manifest', manifest],
    ['project', project],
    ['service', service],
])

describe('project authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        expect(
            [...audited.values()].flatMap((audit) => audit.undeclared)
        ).toEqual([])
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...audited].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['configRepo', 8],
            ['domain', 13],
            ['manifest', 4],
            ['project', 47],
            ['service', 19],
        ])
    })

    it('gates every route; nothing is public', () => {
        expect(
            [...audited.values()].flatMap((audit) => audit.publicSurface)
        ).toEqual([])
    })

    it('keeps the four caller-scoped routes deferred, each naming why', () => {
        // A list or stream has no single project id; the handler read-checks every project it can emit.
        expect(
            [...audited.values()].flatMap((audit) => audit.deferred)
        ).toEqual([
            'configRepo.status',
            'configRepo.plan',
            'configRepo.apply',
            'configRepo.rollback',
            'configRepo.drift',
            'configRepo.history',
            'configRepo.managed',
            'configRepo.sync',
            'domain.checkSubdomainAvailability',
            'project.list',
            'project.streamQuery',
            'service.list',
            'service.streamQuery',
        ])
    })

    it('accounts for every namespace the service binds', () => {
        expect([...audited.keys()].sort()).toEqual(
            Object.keys(projectServiceContract).sort()
        )
    })
})
