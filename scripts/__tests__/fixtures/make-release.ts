#!/usr/bin/env bun
/**
 * Deterministic signed-release fixtures for `scripts/__tests__/*.sh`.
 *
 * Writes a signed manifest, a detached-signature manifest, a tampered manifest,
 * the publication artifacts and a tiny setup-UI tree. Everything is generated
 * in a temp directory; nothing here talks to a registry or the network.
 *
 *   bun --bun scripts/__tests__/fixtures/make-release.ts --out /tmp/release
 */

import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
    PLATFORM_IMAGE_KEYS,
    canonicalJson,
    hashManifest,
    releaseManifestSchema,
    sha256Hex,
    signDetachedSignature,
    signManifestSignature,
    type ImageRef,
    type PlatformImageKey,
    type PlatformImages,
    type ReleaseManifest,
} from '../../../packages/release/src/index'

const GIT_SHA = 'd'.repeat(40)
const DIGEST = `sha256:${'a'.repeat(64)}`
const VERSION = '9.9.9'

class UsageError extends Error {}

const fail = (message: string): never => {
    throw new UsageError(message)
}

const parseOut = (argv: readonly string[]): string => {
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index]
        if (argument === undefined) break
        if (argument === '-h' || argument === '--help') {
            console.log('Usage: bun --bun make-release.ts --out <dir>')
            process.exit(0)
        }
        if (argument === '--out') {
            const value = argv[index + 1]
            if (value === undefined) fail('--out needs a value')
            return resolve(value)
        }
        if (argument.startsWith('--out=')) {
            return resolve(argument.slice('--out='.length))
        }
        fail(`Unknown argument '${argument}'`)
    }
    return fail('--out is required')
}

const images = (): PlatformImages =>
    Object.fromEntries(
        PLATFORM_IMAGE_KEYS.map((key: PlatformImageKey) => {
            const repository = `ghcr.io/acme/deployer/${key}`
            const image: ImageRef = {
                key,
                repository,
                tag: VERSION,
                digest: DIGEST,
                ref: `${repository}@${DIGEST}`,
                source: 'registry',
                platforms: ['linux/amd64', 'linux/arm64'],
            }
            return [key, image]
        })
    ) as PlatformImages

const main = (argv: readonly string[]): void => {
    const outDir = parseOut(argv)
    mkdirSync(outDir, { recursive: true })
    mkdirSync(join(outDir, 'setup-ui'), { recursive: true })

    const indexHtml = Buffer.from('<html>setup ui fixture</html>\n', 'utf8')
    writeFileSync(join(outDir, 'setup-ui/index.html'), indexHtml)
    const uiManifest = {
        uiVersion: '9-0',
        protocolVersion: 1,
        commit: GIT_SHA,
        entry: 'index.html',
        files: [
            {
                path: 'index.html',
                size: indexHtml.byteLength,
                sha256: sha256Hex(indexHtml),
            },
        ],
    }
    const uiHash = sha256Hex(canonicalJson(uiManifest))

    const unsigned = {
        schema: 1,
        release: {
            version: VERSION,
            channel: 'stable',
            createdAt: '2026-12-04T00:00:00.000Z',
            gitSha: GIT_SHA,
            minCliVersion: '1.0.0',
            protocol: { min: 1, max: 1 },
            schema: {
                local: 1,
                global: '20261204000000_fixture',
                minAppVersion: '1.0.0',
            },
            previousVersion: null,
        },
        source: { kind: 'registry', registry: 'ghcr.io/acme/deployer' },
        images: images(),
        artifacts: {
            setupUi: {
                version: '9-0',
                url: 'https://cdn.example/setup-ui/9-0/',
                sha256: uiHash,
                sizeBytes: indexHtml.byteLength,
                protocol: 1,
                entry: 'index.html',
            },
        },
    }

    const keyPair = generateKeyPairSync('ed25519')
    const privateKey = keyPair.privateKey
    const publicKey = keyPair.publicKey
        .export({ format: 'pem', type: 'spki' })
        .toString()
    writeFileSync(join(outDir, 'release-public.pem'), publicKey)

    const signed = releaseManifestSchema.parse({
        ...unsigned,
        signature: signManifestSignature(
            unsigned,
            privateKey,
            'fixture-release'
        ),
    })
    writeFileSync(
        join(outDir, 'release-manifest.json'),
        `${JSON.stringify(signed, null, 4)}\n`
    )
    writeFileSync(
        join(outDir, 'release-manifest.json.sig'),
        `${signed.signature?.value ?? ''}\n`
    )
    writeFileSync(
        join(outDir, 'release-manifest.sha256'),
        `${hashManifest(signed)}\n`
    )

    const detached = releaseManifestSchema.parse({
        ...unsigned,
        signature: null,
    })
    writeFileSync(
        join(outDir, 'release-detached.json'),
        `${JSON.stringify(detached, null, 4)}\n`
    )
    writeFileSync(
        join(outDir, 'release-detached.json.sig'),
        `${signDetachedSignature(unsigned, privateKey)}\n`
    )

    // Tampered after signing: structurally valid, cryptographically invalid.
    const tampered: ReleaseManifest = releaseManifestSchema.parse({
        ...signed,
        release: { ...signed.release, version: '9.9.8' },
    })
    writeFileSync(
        join(outDir, 'release-bad.json'),
        `${JSON.stringify(tampered, null, 4)}\n`
    )

    writeFileSync(
        join(outDir, 'release-artifacts.json'),
        `${JSON.stringify(
            {
                schema: 1,
                release: {
                    version: signed.release.version,
                    channel: signed.release.channel,
                    createdAt: signed.release.createdAt,
                    gitSha: signed.release.gitSha,
                },
                platform: signed.images,
                additionalImages: { relay: null },
                setupUi: signed.artifacts.setupUi,
                manifest: {
                    file: 'release-manifest.json',
                    sha256: hashManifest(signed),
                    signed: true,
                },
            },
            null,
            4
        )}\n`
    )
    writeFileSync(
        join(outDir, 'setup-ui-artifact.json'),
        `${JSON.stringify({ ...uiManifest, sha256: uiHash }, null, 4)}\n`
    )
}

try {
    main(process.argv.slice(2))
} catch (error: unknown) {
    if (error instanceof UsageError) {
        console.error(`make-release: ${error.message}`)
    } else if (error instanceof Error) {
        console.error(`make-release: ${error.message}`)
    } else {
        console.error(error)
    }
    process.exit(1)
}
