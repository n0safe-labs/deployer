import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { DatabaseController } from './modules/database/controllers/database.controller'
import { DeploymentReleaseSetController } from './modules/deployment/controllers/deployment-release-set.controller'
import { DeploymentController } from './modules/deployment/controllers/deployment.controller'
import { VolumeBackupController } from './modules/deployment/controllers/volume-backup.controller'
import { DockerSwarmDataController } from './modules/docker/controllers/docker-swarm-data.controller'
import { DockerController } from './modules/docker/controllers/docker.controller'
import { MeteringController } from './modules/metering/controllers/metering.controller'
import { RegistryController } from './modules/registry/controllers/registry.controller'

/**
 * Every procedure this service exposes declares what it requires (`AUTHZ-012`, `SEC-064`).
 *
 * The declarations live in the controllers; this walks the controllers the service mounts and fails when one is added
 * without a declaration. The permission each one names is covered by the catalog's own tests; the audit here is about
 * the *presence* of a decision, which is what a new route silently drops.
 */
const audited = new Map<string, ReturnType<typeof auditController>>([
    ['database', auditController(new DatabaseController(), 'database')],
    ['deployment', auditController(new DeploymentController(), 'deployment')],
    [
        'deploymentReleaseSet',
        auditController(
            new DeploymentReleaseSetController(),
            'deploymentReleaseSet'
        ),
    ],
    [
        'volumeBackup',
        auditController(new VolumeBackupController(), 'volumeBackup'),
    ],
    ['docker', auditController(new DockerController(), 'docker')],
    ['metering', auditController(new MeteringController(), 'metering')],
    ['registry', auditController(new RegistryController(), 'registry')],
    [
        'dockerSwarmData',
        auditController(new DockerSwarmDataController(), 'dockerSwarmData'),
    ],
])

describe('runtime authz declarations', () => {
    it('declares access on every procedure it mounts', () => {
        expect(
            [...audited.values()].flatMap((audit) => audit.undeclared)
        ).toEqual([])
    })

    it('keeps the converted surface whole: a dropped method fails here before the boot does', () => {
        expect(
            [...audited].map(([name, audit]) => [name, audit.declared.length])
        ).toEqual([
            ['database', 14],
            // 71 is the DeploymentController's current surface; the extra route is the
            // concurrent queue-concurrency procedure, already pinned in its own spec.
            ['deployment', 71],
            ['deploymentReleaseSet', 3],
            ['volumeBackup', 8],
            ['docker', 42],
            ['metering', 1],
            ['registry', 5],
            ['dockerSwarmData', 6],
        ])
    })

    it('keeps exactly one public route: the deploy hook, whose token is its gate', () => {
        const publicSurface = [...audited.values()].flatMap(
            (audit) => audit.publicSurface
        )
        expect(publicSurface.map((entry) => entry.path)).toEqual([
            'deployment.deployHook',
        ])
        for (const entry of publicSurface) {
            expect(entry.reason.trim()).not.toBe('')
        }
    })
})
