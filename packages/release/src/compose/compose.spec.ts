import { describe, expect, it } from 'vitest'

import { localManifest, registryManifest } from '../__tests__/fixtures'
import {
    DEFAULT_LOCAL_BUILD_DOCKERFILES,
    PLATFORM_IMAGE_ENV,
    PLATFORM_IMAGE_VERSION_ENV,
    toComposeRelease,
} from './compose'
import { PLATFORM_IMAGE_KEYS, type PlatformImages } from '../manifest/manifest'

describe('toComposeRelease', () => {
    it('maps every registry image to its existing Compose variable', () => {
        const manifest = registryManifest()
        const release = toComposeRelease(manifest.images, {
            source: 'registry',
            releaseVersion: manifest.release.version,
        })

        expect(release.action).toBe('pull')
        expect(release.noBuild).toBe(true)
        expect(release.args[0]).toBe('pull')
        expect(release.env.DEPLOYER_SVC_ORCHESTRATOR_IMAGE).toBe(
            manifest.images.orchestrator.ref
        )
        expect(release.env.DEPLOYER_SETUP_IMAGE).toBe(manifest.images.setup.ref)
        expect(release.env.DEPLOYER_BFF_IMAGE).toBe(manifest.images.bff.ref)
        expect(release.env.MANAGED_WEB_APP_IMAGE).toBe(manifest.images.web.ref)
        expect(release.env.DEPLOYER_WEB_IMAGE).toBe(manifest.images.web.ref)
        expect(release.env.NODE_AGENT_IMAGE).toBe(manifest.images.nodeAgent.ref)
        expect(release.env.DEPLOYER_SCANNER_RUNNER_IMAGE).toBe(
            manifest.images.scannerRunner.ref
        )
        expect(release.env.DEPLOYER_IMAGE_SOURCE).toBe('registry')
        expect(release.env.DEPLOYER_RELEASE_VERSION).toBe('1.4.2')
        for (const key of PLATFORM_IMAGE_KEYS) {
            expect(PLATFORM_IMAGE_ENV[key].length).toBeGreaterThan(0)
        }
    })

    it('pulls orchestrator, setup and node agent producers but not setup', () => {
        const release = toComposeRelease(registryManifest().images, {
            source: 'registry',
        })
        expect(release.services).toContain('build-svc-orchestrator')
        expect(release.services).toContain('build-svc-node-agent')
        expect(release.services).toContain('build-svc-bff')
        // setup has no image: in Compose; it is pulled and retagged separately.
        expect(release.services).not.toContain('setup-prod')
        expect(release.services).not.toContain('scanner-runner')
        expect(release.warnings.join(' ')).toMatch(/setup has no image/)
    })

    it('builds from the production Dockerfiles for local-build', () => {
        const manifest = localManifest()
        const source = manifest.source
        if (source.kind !== 'local-build')
            throw new Error('expected a local-build manifest')
        const release = toComposeRelease(manifest.images, {
            source: 'local-build',
            releaseVersion: manifest.release.version,
            dockerfiles: source.dockerfiles,
        })

        expect(release.action).toBe('build')
        expect(release.noBuild).toBe(false)
        expect(release.args[0]).toBe('build')
        expect(release.services).toContain('setup-prod')
        expect(release.services).toContain('build-svc-orchestrator')
        expect(release.services).toContain('build-svc-node-agent')
        expect(release.services).toContain('doc-prod')
        expect(release.dockerfiles).toEqual(source.dockerfiles)
        expect(release.env.DEPLOYER_SETUP_IMAGE).toBe('deployer-setup:local')
        expect(release.env.NODE_AGENT_IMAGE).toBe(
            'deployer-svc-node-agent:local'
        )
    })

    it('exposes the production Dockerfiles as the local default', () => {
        expect(DEFAULT_LOCAL_BUILD_DOCKERFILES).toContain(
            'infra/docker/builder/setup/Dockerfile.setup.prod'
        )
        expect(DEFAULT_LOCAL_BUILD_DOCKERFILES).toContain(
            'infra/docker/builder/api/Dockerfile.api.prod'
        )
        expect(DEFAULT_LOCAL_BUILD_DOCKERFILES).toContain(
            'infra/docker/builder/node-agent/Dockerfile.svc-node-agent'
        )
    })

    it('declares a version variable for every upgradeable service only', () => {
        expect(PLATFORM_IMAGE_VERSION_ENV).toEqual({
            orchestrator: 'DEPLOYER_SVC_ORCHESTRATOR_VERSION',
            bff: 'DEPLOYER_BFF_VERSION',
            health: 'DEPLOYER_SVC_HEALTH_VERSION',
            identity: 'DEPLOYER_SVC_IDENTITY_VERSION',
            project: 'DEPLOYER_SVC_PROJECT_VERSION',
            fleet: 'DEPLOYER_SVC_FLEET_VERSION',
            runtime: 'DEPLOYER_SVC_RUNTIME_VERSION',
            jobs: 'DEPLOYER_SVC_JOBS_VERSION',
            agent: 'DEPLOYER_SVC_AGENT_VERSION',
            workerExecution: 'DEPLOYER_WORKER_EXECUTION_VERSION',
            workerDelivery: 'DEPLOYER_WORKER_DELIVERY_VERSION',
            workerMaintenance: 'DEPLOYER_WORKER_MAINTENANCE_VERSION',
            workerReconciliation: 'DEPLOYER_WORKER_RECONCILIATION_VERSION',
        })
    })

    it('emits each service version from its image', () => {
        const manifest = registryManifest()
        const images = {
            ...manifest.images,
            health: { ...manifest.images.health, version: '1.5.0' },
        }
        const release = toComposeRelease(images, {
            source: 'registry',
            releaseVersion: manifest.release.version,
        })

        expect(release.env.DEPLOYER_SVC_HEALTH_VERSION).toBe('1.5.0')
        expect(release.env.DEPLOYER_SVC_IDENTITY_VERSION).toBe('1.4.2')
        expect(release.env.DEPLOYER_BFF_VERSION).toBe('1.4.2')
        expect(release.env.DEPLOYER_SVC_ORCHESTRATOR_VERSION).toBe('1.4.2')
        expect(release.env.DEPLOYER_RELEASE_VERSION).toBe('1.4.2')
    })

    it('falls back to the release version when an image has none', () => {
        const manifest = registryManifest()
        const images = {
            ...manifest.images,
            bff: { ...manifest.images.bff, version: undefined },
        }
        const release = toComposeRelease(images, {
            source: 'registry',
            releaseVersion: '2.0.0',
        })
        expect(release.env.DEPLOYER_BFF_VERSION).toBe('2.0.0')
    })

    it('omits version variables when neither the image nor the release names one', () => {
        const manifest = registryManifest()
        const images = Object.fromEntries(
            Object.entries(manifest.images).map(([key, image]) => [
                key,
                { ...image, version: undefined },
            ])
        ) as PlatformImages
        const release = toComposeRelease(images, { source: 'registry' })
        expect(release.env.DEPLOYER_BFF_VERSION).toBeUndefined()
        expect(release.env.DEPLOYER_RELEASE_VERSION).toBeUndefined()
    })
})
