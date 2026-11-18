import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerUnavailable } from '@deployer/docker'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import {
    RegistryPublisher,
    type ReleaseArtifactRecorder,
} from './registry-publisher'

import type { RegistryPushConfig } from './registry-config'

const config: RegistryPushConfig = {
    prefix: 'ghcr.io/acme',
}

const credentials = [
    { host: 'ghcr.io', username: 'robot', password: 'secret' },
] as const

const LOCAL_ID = `sha256:${'c'.repeat(64)}`

const engine = (overrides?: {
    tag?: ReturnType<typeof vi.fn>
    push?: ReturnType<typeof vi.fn>
    inspect?: ReturnType<typeof vi.fn>
}) => ({
    images: {
        tag: overrides?.tag ?? vi.fn(() => Effect.void),
        // A locally built image has no repo digest until it is pushed, so the engine answers with
        // its image id — still a pin on exactly these bytes.
        inspect:
            overrides?.inspect ??
            vi.fn(() => Effect.succeed({ Id: LOCAL_ID, RepoDigests: [] })),
        push:
            overrides?.push ??
            vi.fn(() =>
                Effect.succeed({
                    image: `ghcr.io/acme/deployer/svc@sha256:${'a'.repeat(64)}`,
                    digest: `sha256:${'a'.repeat(64)}`,
                })
            ),
    },
})

const recorder = (): ReleaseArtifactRecorder => ({
    recordReleaseArtifact: vi.fn(() => Promise.resolve()),
})

describe('RegistryPublisher', () => {
    it('with no registry configured keeps the local tag and records the local image digest', async () => {
        const tag = vi.fn(() => Effect.void)
        const push = vi.fn(() => Effect.void)
        const record = recorder()
        const publisher = new RegistryPublisher(
            engine({ tag, push }) as never,
            record,
            null
        )

        const image = await Effect.runPromise(
            publisher.publish({
                deploymentId: 'dep-1',
                image: 'deployer/svc:dep-1-dockerfile',
                registryCredentials: credentials,
                cacheTag: 'deployer/svc:cache',
            })
        )

        expect(image).toBe('deployer/svc:dep-1-dockerfile')
        expect(push).not.toHaveBeenCalled()
        // DEPLOY-005: a single-node build is still pinned — the digest is the engine's own answer
        // for that image, so the row has one without a registry.
        expect(record.recordReleaseArtifact).toHaveBeenCalledWith('dep-1', {
            image: 'deployer/svc:dep-1-dockerfile',
            digest: LOCAL_ID,
            recordedAt: expect.any(String),
        })
        // The cache tag is still seeded: a single-node redeploy reuses layers.
        expect(tag).toHaveBeenCalledWith('deployer/svc:dep-1-dockerfile', {
            repository: 'deployer/svc',
            tag: 'cache',
        })
    })

    it('pushes to the configured registry and returns the DIGEST reference', async () => {
        const tag = vi.fn(() => Effect.void)
        const push = vi.fn(() =>
            Effect.succeed({
                image: `ghcr.io/acme/deployer/svc@sha256:${'b'.repeat(64)}`,
                digest: `sha256:${'b'.repeat(64)}`,
            })
        )
        const record = recorder()
        const publisher = new RegistryPublisher(
            engine({ tag, push }) as never,
            record,
            config
        )

        const image = await Effect.runPromise(
            publisher.publish({
                deploymentId: 'dep-1',
                image: 'deployer/svc:dep-1-dockerfile',
                registryCredentials: credentials,
            })
        )

        expect(image).toBe(`ghcr.io/acme/deployer/svc@sha256:${'b'.repeat(64)}`)
        expect(tag).toHaveBeenCalledWith('deployer/svc:dep-1-dockerfile', {
            repository: 'ghcr.io/acme/deployer/svc',
            tag: 'dep-1-dockerfile',
        })
        expect(push).toHaveBeenCalledWith(
            'ghcr.io/acme/deployer/svc:dep-1-dockerfile',
            expect.objectContaining({
                registryAuth: {
                    username: 'robot',
                    password: 'secret',
                    serveraddress: 'ghcr.io',
                },
            })
        )
        // The manifest records the digest, so a rollback/audit can name the exact image.
        expect(record.recordReleaseArtifact).toHaveBeenCalledWith(
            'dep-1',
            expect.objectContaining({
                image: `ghcr.io/acme/deployer/svc@sha256:${'b'.repeat(64)}`,
                digest: `sha256:${'b'.repeat(64)}`,
            })
        )
    })

    it('a failed push is an error, never a silent fallback to the local tag', async () => {
        const push = vi.fn(() =>
            Effect.fail(new DockerUnavailable({ reason: 'registry refused' }))
        )
        const record = recorder()
        const publisher = new RegistryPublisher(
            engine({ push }) as never,
            record,
            config
        )

        const failure = await Effect.runPromise(
            Effect.flip(
                publisher.publish({
                    deploymentId: 'dep-1',
                    image: 'deployer/svc:dep-1-dockerfile',
                    registryCredentials: credentials,
                })
            )
        )

        expect(failure).toBeInstanceOf(DockerUnavailable)
        expect(record.recordReleaseArtifact).not.toHaveBeenCalled()
    })

    it('fails the deploy when the digest cannot be recorded', async () => {
        const publisher = new RegistryPublisher(
            engine() as never,
            {
                recordReleaseArtifact: vi.fn(() =>
                    Promise.reject(new Error('db is down'))
                ),
            },
            config
        )

        const failure = await Effect.runPromise(
            Effect.flip(
                publisher.publish({
                    deploymentId: 'dep-1',
                    image: 'deployer/svc:dep-1-dockerfile',
                    registryCredentials: credentials,
                })
            )
        )

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect((failure as RuntimeInvalid).reason).toMatch(
            /digest could not be recorded in the release manifest/
        )
    })
})
