import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
    localManifest,
    registryManifest,
    registryManifestObject,
} from '../__tests__/fixtures'
import {
    ReleaseResolver,
    type ReleaseResolutionInput,
    type ReleaseResolverIo,
} from './resolver'
import {
    sha256Hex,
    signDetachedSignature,
    signManifestSignature,
} from '../signature/signature'

import type { ReleaseError } from '../errors'

const keyPair = generateKeyPairSync('ed25519')
const privatePem = keyPair.privateKey.export({ format: 'pem', type: 'pkcs8' })
const publicPem = keyPair.publicKey.export({ format: 'pem', type: 'spki' })

const signedRegistryManifest = () => {
    const unsigned = registryManifest()
    return registryManifest({
        signature: signManifestSignature(unsigned, privatePem, 'release-2026'),
    })
}

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
    Effect.runPromise(effect)

const rejection = async <A>(
    effect: Effect.Effect<A, ReleaseError>
): Promise<ReleaseError> => {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('Expected the resolver to fail')
    return Cause.squash(exit.cause) as ReleaseError
}

let directory: string

beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'deployer-release-'))
})

afterAll(async () => {
    await rm(directory, { recursive: true, force: true })
})

const writeJson = async (name: string, value: unknown): Promise<string> => {
    const path = join(directory, name)
    await writeFile(path, JSON.stringify(value), 'utf8')
    return path
}

const resolveWith = (
    options: ConstructorParameters<typeof ReleaseResolver.live>[0],
    input: ReleaseResolutionInput = {}
) => new ReleaseResolver.live(options).resolve(input)

describe('ReleaseResolver registry', () => {
    it('resolves a signed digest-pinned manifest from a file', async () => {
        const manifest = signedRegistryManifest()
        const path = await writeJson('release.json', manifest)
        const result = await run(
            resolveWith(
                {
                    environment: 'production',
                    publicKeys: { 'release-2026': publicPem },
                },
                { imageSource: 'registry', manifestUrl: path }
            )
        )

        expect(result.source).toBe('registry')
        expect(result.manifestOrigin).toBe('file')
        expect(result.images.bff.digest).toBe(manifest.images.bff.digest)
        expect(result.compose.action).toBe('pull')
        expect(result.compose.env.DEPLOYER_BFF_IMAGE).toBe(
            manifest.images.bff.ref
        )
        expect(result.compose.env.DEPLOYER_SVC_ORCHESTRATOR_IMAGE).toBe(
            manifest.images.orchestrator.ref
        )
        expect(result.compose.env.DEPLOYER_BFF_VERSION).toBe(
            manifest.release.version
        )
    })

    it('reads a detached .sig file next to the manifest', async () => {
        const manifest = registryManifest()
        const path = await writeJson('release-detached.json', manifest)
        await writeFile(
            `${path}.sig`,
            signDetachedSignature(manifest, privatePem),
            'utf8'
        )
        const result = await run(
            resolveWith(
                {
                    environment: 'production',
                    publicKey: publicPem,
                },
                { imageSource: 'registry', manifestUrl: path }
            )
        )

        expect(result.manifest.signature).not.toBeNull()
        expect(result.images.bff.digest).toBe(manifest.images.bff.digest)
    })

    it('resolves a manifest from a URL', async () => {
        const manifest = signedRegistryManifest()
        const manifestUrl = 'https://releases.example/1.4.2.json'
        const io: ReleaseResolverIo = {
            fetchText: (url) =>
                url === manifestUrl ? JSON.stringify(manifest) : null,
        }
        const result = await run(
            resolveWith(
                {
                    environment: 'production',
                    publicKey: publicPem,
                    io,
                },
                { imageSource: 'registry', manifestUrl }
            )
        )

        expect(result.manifestOrigin).toBe('url')
        expect(result.images.setup.ref).toBe(manifest.images.setup.ref)
    })

    it('selects the highest non-yanked release from a signed channel index', async () => {
        const manifest = signedRegistryManifest()
        const manifestText = JSON.stringify(manifest)
        const manifestUrl = 'https://releases.example/1.4.2.json'
        const indexUrl = 'https://releases.example/stable.json'
        const unsignedIndex = {
            schema: 1,
            channel: 'stable',
            generatedAt: '2026-12-03T10:00:00.000Z',
            serial: 7,
            releases: [
                {
                    version: '1.4.2',
                    manifestUrl,
                    manifestSha256: sha256Hex(manifestText),
                    publishedAt: '2026-12-03T10:00:00.000Z',
                    yanked: false,
                },
                {
                    version: '1.4.1',
                    manifestUrl: 'https://releases.example/1.4.1.json',
                    manifestSha256: sha256Hex('older'),
                    publishedAt: '2026-12-02T10:00:00.000Z',
                    yanked: false,
                },
            ],
            signature: {
                algorithm: 'ed25519',
                keyId: 'release-2026',
                value: 'placeholder',
            },
        }
        const index = {
            ...unsignedIndex,
            signature: signManifestSignature(
                unsignedIndex,
                privatePem,
                'release-2026'
            ),
        }
        const io: ReleaseResolverIo = {
            fetchText: (url) => {
                if (url === indexUrl) return JSON.stringify(index)
                if (url === manifestUrl) return manifestText
                return null
            },
        }
        const result = await run(
            resolveWith(
                {
                    environment: 'production',
                    publicKey: publicPem,
                    io,
                },
                {
                    imageSource: 'registry',
                    manifestUrl: indexUrl,
                    cachedChannelSerial: 6,
                }
            )
        )

        expect(result.manifestOrigin).toBe('channel-index')
        expect(result.manifest.release.version).toBe('1.4.2')
        expect(result.images.bff.ref).toBe(manifest.images.bff.ref)
    })

    it('rejects a stale channel index', async () => {
        const manifest = signedRegistryManifest()
        const manifestText = JSON.stringify(manifest)
        const identifier = {
            schema: 1,
            channel: 'stable',
            generatedAt: '2026-12-03T10:00:00.000Z',
            serial: 5,
            releases: [
                {
                    version: '1.4.2',
                    manifestUrl: 'https://releases.example/1.4.2.json',
                    manifestSha256: sha256Hex(manifestText),
                    publishedAt: '2026-12-03T10:00:00.000Z',
                    yanked: false,
                },
            ],
            signature: {
                algorithm: 'ed25519',
                keyId: 'release-2026',
                value: 'placeholder',
            },
        }
        const index = {
            ...identifier,
            signature: signManifestSignature(
                identifier,
                privatePem,
                'release-2026'
            ),
        }
        const error = await rejection(
            resolveWith(
                {
                    environment: 'production',
                    publicKey: publicPem,
                    io: {
                        fetchText: () => JSON.stringify(index),
                    },
                },
                {
                    imageSource: 'registry',
                    manifestUrl: 'https://releases.example/stable.json',
                    cachedChannelSerial: 6,
                }
            )
        )
        expect(error._tag).toBe('ReleaseChannelStale')
    })
})

describe('ReleaseResolver local-build', () => {
    it('synthesizes a :local manifest with production Dockerfiles', async () => {
        const result = await run(
            resolveWith(
                { environment: 'local' },
                { imageSource: 'local-build' }
            )
        )

        expect(result.source).toBe('local-build')
        expect(result.manifestOrigin).toBe('local')
        expect(result.images.bff.ref).toBe('deployer-svc-bff:local')
        expect(result.images.setup.ref).toBe('deployer-setup:local')
        expect(result.compose.action).toBe('build')
        expect(result.compose.services).toContain('setup-prod')
        expect(result.compose.services).toContain('build-svc-orchestrator')
        expect(result.compose.services).toContain('build-svc-node-agent')
        expect(result.compose.dockerfiles).toContain(
            'infra/docker/builder/setup/Dockerfile.setup.prod'
        )
        expect(result.compose.env.DEPLOYER_SVC_ORCHESTRATOR_IMAGE).toBe(
            'deployer-svc-orchestrator:local'
        )
        expect(result.compose.env.NODE_AGENT_IMAGE).toBe(
            'deployer-svc-node-agent:local'
        )
        for (const image of Object.values(result.images)) {
            expect(image.ref.endsWith(':local')).toBe(true)
            expect(image.source).toBe('local-build')
            expect(image.version).toBe('0.0.0-local')
        }
        expect(result.compose.env.DEPLOYER_BFF_VERSION).toBe('0.0.0-local')
    })

    it('resolves a local manifest from a file and preserves image ids', async () => {
        const manifest = localManifest()
        const path = await writeJson('release-local.json', manifest)
        const result = await run(
            resolveWith(
                { environment: 'local' },
                { imageSource: 'local-build', manifestUrl: path }
            )
        )

        expect(result.manifestOrigin).toBe('file')
        expect(result.images.bff.imageId).toBe(manifest.images.bff.imageId)
        expect(result.compose.action).toBe('build')
    })

    it('allows an air-gapped local build in production only with opt-in', async () => {
        const result = await run(
            resolveWith(
                { environment: 'production', allowLocalBuild: true },
                { imageSource: 'local-build' }
            )
        )
        expect(result.source).toBe('local-build')
        expect(result.warnings.join(' ')).toMatch(/Air-gapped production/)
    })
})

describe('ReleaseResolver fail-closed behavior', () => {
    it('rejects an unsigned registry manifest in production', async () => {
        const path = await writeJson('unsigned.json', registryManifest())
        const error = await rejection(
            resolveWith(
                { environment: 'production', publicKey: publicPem },
                { imageSource: 'registry', manifestUrl: path }
            )
        )
        expect(error._tag).toBe('ReleaseSignatureInvalid')
    })

    it('rejects production local-build without the opt-in', async () => {
        const error = await rejection(
            resolveWith(
                { environment: 'production' },
                { imageSource: 'local-build' }
            )
        )
        expect(error._tag).toBe('LocalBuildRefused')
    })

    it('rejects a tag-only image override in production', async () => {
        const path = await writeJson('signed.json', signedRegistryManifest())
        const error = await rejection(
            resolveWith(
                { environment: 'production', publicKey: publicPem },
                {
                    imageSource: 'registry',
                    manifestUrl: path,
                    overrides: { bff: 'deployer-svc-bff:latest' },
                }
            )
        )
        expect(error._tag).toBe('ImageNotDigestPinned')
    })

    it('allows a tag-only override only when the production toggle is set', async () => {
        const manifest = signedRegistryManifest()
        const path = await writeJson('signed-toggle.json', manifest)
        const result = await run(
            resolveWith(
                {
                    environment: 'production',
                    publicKey: publicPem,
                    allowTagDeploy: true,
                },
                {
                    imageSource: 'registry',
                    manifestUrl: path,
                    overrides: { bff: 'deployer-svc-bff:latest' },
                }
            )
        )
        expect(result.images.bff.ref).toBe('deployer-svc-bff:latest')
        expect(result.images.bff.version).toBe(manifest.images.bff.version)
        expect(result.compose.env.DEPLOYER_BFF_VERSION).toBe(
            manifest.images.bff.version
        )
    })

    it('keeps an absent image version absent on override', async () => {
        const raw = registryManifestObject()
        const images = { ...raw.images } as Record<string, unknown>
        delete (images.bff as Record<string, unknown>).version
        const unsigned = { ...raw, images }
        const manifest = {
            ...unsigned,
            signature: signManifestSignature(
                unsigned,
                privatePem,
                'release-2026'
            ),
        }
        const path = await writeJson('signed-toggle-legacy.json', manifest)
        const result = await run(
            resolveWith(
                {
                    environment: 'production',
                    publicKey: publicPem,
                    allowTagDeploy: true,
                },
                {
                    imageSource: 'registry',
                    manifestUrl: path,
                    overrides: { bff: 'deployer-svc-bff:latest' },
                }
            )
        )
        expect(result.images.bff.ref).toBe('deployer-svc-bff:latest')
        expect(result.images.bff.version).toBeUndefined()
    })

    it('requires a configured manifest in registry mode', async () => {
        const error = await rejection(
            resolveWith(
                { environment: 'production' },
                { imageSource: 'registry' }
            )
        )
        expect(error._tag).toBe('ReleaseManifestUnavailable')
    })

    it('never uses a registry manifest for a local-build request', async () => {
        const path = await writeJson(
            'registry-for-local.json',
            registryManifest()
        )
        const error = await rejection(
            resolveWith(
                { environment: 'local' },
                { imageSource: 'local-build', manifestUrl: path }
            )
        )
        expect(error._tag).toBe('ReleaseSourceMismatch')
    })

    it('rejects a structurally invalid manifest before resolving images', async () => {
        const raw = registryManifestObject()
        raw.images.bff = { ...raw.images.bff, digest: null }
        const path = await writeJson('bad-digest.json', raw)
        const error = await rejection(
            resolveWith(
                { environment: 'local' },
                { imageSource: 'registry', manifestUrl: path }
            )
        )
        expect(error._tag).toBe('ReleaseManifestInvalid')
    })

    it('honours the requireSignature toggle in local mode', async () => {
        const path = await writeJson('unsigned-local.json', registryManifest())
        const error = await rejection(
            resolveWith(
                {
                    environment: 'local',
                    publicKey: publicPem,
                    requireSignature: true,
                },
                { imageSource: 'registry', manifestUrl: path }
            )
        )
        expect(error._tag).toBe('ReleaseSignatureInvalid')
    })

    it('warns, but resolves, a signed manifest it cannot verify in local mode', async () => {
        const path = await writeJson(
            'signed-unverified.json',
            signedRegistryManifest()
        )
        const result = await run(
            resolveWith(
                { environment: 'local' },
                { imageSource: 'registry', manifestUrl: path }
            )
        )
        expect(result.warnings.join(' ')).toMatch(/not verified/)
    })

    it('rejects remote manifests while offline', async () => {
        const error = await rejection(
            resolveWith(
                { environment: 'production' },
                {
                    imageSource: 'registry',
                    manifestUrl: 'https://releases.example/1.4.2.json',
                    offline: true,
                }
            )
        )
        expect(error._tag).toBe('ReleaseManifestUnavailable')
    })

    it('rejects a CLI below the manifest minimum', async () => {
        const path = await writeJson(
            'signed-cli.json',
            signedRegistryManifest()
        )
        const error = await rejection(
            resolveWith(
                { environment: 'production', publicKey: publicPem },
                {
                    imageSource: 'registry',
                    manifestUrl: path,
                    cliVersion: '0.9.0',
                }
            )
        )
        expect(error._tag).toBe('CliTooOld')
    })
})
