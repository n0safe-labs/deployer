import { describe, expect, it } from 'vitest'

import {
    ARTIFACT_HASH,
    DIGEST,
    GIT_SHA,
    localManifest,
    localManifestObject,
    registryManifest,
    registryManifestObject,
} from '../__tests__/fixtures'
import {
    imageVersion,
    manifestProblems,
    releaseManifestSchema,
    versionInfoSchema,
} from './manifest'

const issuePaths = (result: {
    readonly success: boolean
    readonly error?: { readonly issues: readonly { path: PropertyKey[] }[] }
}): string[] =>
    result.success
        ? []
        : (result.error?.issues ?? []).map((issue) =>
              issue.path.map(String).join('.')
          )

describe('releaseManifestSchema', () => {
    it('accepts a complete registry manifest', () => {
        const parsed = releaseManifestSchema.parse(registryManifestObject())
        expect(parsed.schema).toBe(1)
        expect(parsed.images.bff.digest).toBe(DIGEST)
        expect(parsed.images.bff.ref).toBe(
            `ghcr.io/acme/deployer/bff@${DIGEST}`
        )
    })

    it('accepts a complete local-build manifest with image ids', () => {
        const parsed = releaseManifestSchema.parse(localManifestObject())
        expect(parsed.source.kind).toBe('local-build')
        expect(parsed.images.setup.ref).toBe('deployer-setup:local')
        expect(parsed.images.setup.imageId).toBe(DIGEST)
    })

    it('requires every platform image key', () => {
        const raw = registryManifestObject()
        const images = { ...raw.images } as Record<string, unknown>
        delete images.health
        const result = releaseManifestSchema.safeParse({ ...raw, images })
        expect(result.success).toBe(false)
        expect(issuePaths(result).some((path) => path.includes('health'))).toBe(
            true
        )
    })

    it('requires a digest on every registry image', () => {
        const raw = registryManifestObject()
        raw.images.bff = { ...raw.images.bff, digest: null }
        const result = releaseManifestSchema.safeParse(raw)
        expect(result.success).toBe(false)
        expect(issuePaths(result)).toContain('images.bff.digest')
    })

    it('rejects a local-build image that claims a registry digest', () => {
        const raw = localManifestObject()
        raw.images.bff = {
            ...raw.images.bff,
            digest: DIGEST,
            ref: `deployer-bff@${DIGEST}`,
        }
        const result = releaseManifestSchema.safeParse(raw)
        expect(result.success).toBe(false)
        expect(issuePaths(result)).toContain('images.bff.digest')
    })

    it('rejects an image key/source that disagrees with the manifest map', () => {
        const raw = registryManifestObject()
        raw.images.bff = { ...raw.images.bff, key: 'web' }
        const result = releaseManifestSchema.safeParse(raw)
        expect(result.success).toBe(false)
        expect(issuePaths(result)).toContain('images.bff.key')
    })

    it('rejects a ref that does not match repository/digest', () => {
        const raw = registryManifestObject()
        raw.images.bff = {
            ...raw.images.bff,
            ref: 'ghcr.io/acme/deployer/bff:1.4.2',
        }
        const result = releaseManifestSchema.safeParse(raw)
        expect(result.success).toBe(false)
        expect(issuePaths(result)).toContain('images.bff.ref')
    })

    it('rejects a reversed protocol range', () => {
        const raw = registryManifestObject()
        raw.release.protocol = { min: 3, max: 2 }
        const result = releaseManifestSchema.safeParse(raw)
        expect(result.success).toBe(false)
        expect(issuePaths(result)).toContain('release.protocol.max')
    })

    it('keeps the image version optional for older manifests', () => {
        const raw = registryManifestObject()
        const images = { ...raw.images } as Record<string, unknown>
        delete (images.bff as Record<string, unknown>).version
        const parsed = releaseManifestSchema.parse({ ...raw, images })
        expect(parsed.images.bff.version).toBeUndefined()
    })

    it('rejects a non-semver image version', () => {
        const raw = registryManifestObject()
        raw.images.bff = { ...raw.images.bff, version: 'not-semver' }
        const result = releaseManifestSchema.safeParse(raw)
        expect(result.success).toBe(false)
        expect(issuePaths(result)).toContain('images.bff.version')
    })
})

describe('imageVersion', () => {
    it('prefers the image version and falls back to the release version', () => {
        const { images } = registryManifest()
        expect(imageVersion(images, 'health', '9.9.9')).toBe('1.4.2')

        const legacy = {
            ...images,
            health: { ...images.health, version: undefined },
        }
        expect(imageVersion(legacy, 'health', '9.9.9')).toBe('9.9.9')
        expect(imageVersion(legacy, 'health', undefined)).toBeUndefined()
    })
})

describe('manifestProblems', () => {
    it('fails closed for an unsigned registry manifest in production', () => {
        const problems = manifestProblems(registryManifest(), {
            environment: 'production',
        })
        expect(problems.map((problem) => problem.code)).toContain(
            'RELEASE_SIGNATURE_MISSING'
        )
    })

    it('accepts a signed, digest-pinned registry manifest in production', () => {
        const manifest = registryManifest({
            signature: {
                algorithm: 'ed25519',
                keyId: 'release-2026',
                value: 'c2lnbmF0dXJl',
            },
        })
        expect(
            manifestProblems(manifest, { environment: 'production' })
        ).toEqual([])
    })

    it('refuses local-build in production unless explicitly allowed', () => {
        const manifest = localManifest()
        const refused = manifestProblems(manifest, {
            environment: 'production',
        })
        expect(refused.map((problem) => problem.code)).toContain(
            'LOCAL_BUILD_REFUSED'
        )
        const allowed = manifestProblems(manifest, {
            environment: 'production',
            allowLocalBuild: true,
        })
        expect(allowed.map((problem) => problem.code)).not.toContain(
            'IMAGE_NOT_DIGEST_PINNED'
        )
        expect(allowed.map((problem) => problem.code)).not.toContain(
            'LOCAL_BUILD_REFUSED'
        )
    })
})

describe('versionInfoSchema', () => {
    it('accepts the full typed version identity', () => {
        const manifest = registryManifest()
        const tier = Object.fromEntries(
            Object.entries(manifest.images).map(([key, image]) => [key, image])
        ) as typeof manifest.images
        const identity = {
            deployment: {
                version: manifest.release.version,
                gitSha: manifest.release.gitSha,
                channel: manifest.release.channel,
                source: 'registry',
            },
            cli: {
                version: '1.4.2',
                gitSha: GIT_SHA,
                channel: 'stable',
            },
            setupUi: {
                version: '1-0',
                sha256: ARTIFACT_HASH,
                protocol: 1,
            },
            protocol: { version: 1, min: 1, max: 1 },
            orchestrator: {
                version: manifest.release.version,
                image: manifest.images.orchestrator.ref,
                digest: manifest.images.orchestrator.digest,
            },
            tier,
            nodeAgent: {
                version: manifest.release.version,
                image: manifest.images.nodeAgent.ref,
                digest: manifest.images.nodeAgent.digest,
            },
            schema: {
                local: 16,
                global: '20261203120000_release',
                minAppVersion: '1.0.0',
            },
        }
        const info = versionInfoSchema.parse(identity)
        expect(Object.keys(info.tier)).toHaveLength(12)
        // Older documents predate per-service versions and must still parse.
        expect(info.services).toBeUndefined()

        const withServices = versionInfoSchema.parse({
            ...identity,
            services: { bff: '1.4.2', health: '1.4.0' },
        })
        expect(withServices.services).toEqual({ bff: '1.4.2', health: '1.4.0' })
    })
})
