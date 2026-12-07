import { beforeAll, describe, expect, it } from 'vitest'

import { configureSchemaCodecs } from '@deployer/nest-schema/codecs/codec-registry'
import {
    buildServerConfigSchema,
    buildServerUpdateBodySchema,
    parseBuildServerUrl,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import {
    buildServerView,
    mergeBuildServerUpdate,
    openBuildServer,
    sealBuildServer,
} from './build-server.model'

/** A deterministic, reversible codec: this spec is about the envelope, not the crypto. */
beforeAll(() => {
    configureSchemaCodecs({
        sealing: {
            seal: (plaintext) =>
                `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
            open: (stored) =>
                Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString(
                    'utf8'
                ),
        },
    })
})

const config = (
    overrides: Partial<Record<string, unknown>> = {}
): BuildServerConfig =>
    buildServerConfigSchema.parse({
        name: 'builder-1',
        url: 'https://build.example.com:2376',
        ...overrides,
    })

describe('build server URL validation', () => {
    it('accepts an HTTPS origin with an explicit port and canonicalises it', () => {
        const { address, problem } = parseBuildServerUrl(
            'https://build.example.com:2376/',
            false
        )
        expect(problem).toBeNull()
        expect(address).toMatchObject({
            origin: 'https://build.example.com:2376',
            host: 'build.example.com',
            port: 2376,
            protocol: 'https',
        })
    })

    it('refuses plain HTTP unless the insecure opt-in is explicit', () => {
        expect(
            parseBuildServerUrl('http://build.example.com:2375', false).problem
        ).toMatch(/must use https/)
        expect(
            parseBuildServerUrl('http://build.example.com:2375', true).address
        ).toMatchObject({ protocol: 'http', port: 2375 })
    })

    it('refuses a missing port, a path, credentials, a query and another protocol', () => {
        expect(
            parseBuildServerUrl('https://build.example.com', false).problem
        ).toMatch(/daemon port/)
        expect(
            parseBuildServerUrl('https://build.example.com:2376/v1.44', false)
                .problem
        ).toMatch(/origin only/)
        expect(
            parseBuildServerUrl(
                'https://user:secret@build.example.com:2376',
                false
            ).problem
        ).toMatch(/credentials/)
        expect(
            parseBuildServerUrl('https://build.example.com:2376?x=1', false)
                .problem
        ).toMatch(/query/)
        expect(
            parseBuildServerUrl('ssh://build.example.com:22', false).problem
        ).toMatch(/https/)
    })

    it('keeps the IPv6 brackets in the origin and removes them for dockerode', () => {
        expect(
            parseBuildServerUrl('https://[::1]:2376', false).address
        ).toMatchObject({
            origin: 'https://[::1]:2376',
            host: '::1',
        })
    })

    it('applies the URL rule through the full config and the update body', () => {
        expect(() =>
            buildServerConfigSchema.parse({
                name: 'builder-1',
                url: 'http://build.example.com:2375',
            })
        ).toThrow(/must use https/)
        expect(
            buildServerUpdateBodySchema.safeParse({
                name: 'builder-1',
                url: 'https://build.example.com:2376',
                concurrency: 11,
            }).success
        ).toBe(false)
        expect(
            buildServerUpdateBodySchema.safeParse({
                name: 'builder-1',
                url: 'http://build.example.com:2375',
                allowInsecure: true,
            }).success
        ).toBe(true)
    })

    it('refuses an out-of-range concurrency', () => {
        for (const concurrency of [0, 11]) {
            expect(() =>
                buildServerConfigSchema.parse({
                    name: 'builder-1',
                    url: 'https://build.example.com:2376',
                    concurrency,
                })
            ).toThrow(/concurrency/)
        }
    })

    it('requires the client certificate and key as a pair', () => {
        expect(() =>
            buildServerConfigSchema.parse({
                name: 'builder-1',
                url: 'https://build.example.com:2376',
                clientCertificate: '-----BEGIN CERTIFICATE-----',
            })
        ).toThrow(/together/)
        expect(() =>
            buildServerConfigSchema.parse({
                name: 'builder-1',
                url: 'https://build.example.com:2376',
                clientCertificate: 'cert',
                clientKey: 'key',
            })
        ).not.toThrow()
    })
})

describe('sealing and redaction', () => {
    it('seals every TLS value and opens it for the engine only', () => {
        const sealed = sealBuildServer(
            config({
                caCertificate: 'ca-pem',
                clientCertificate: 'cert-pem',
                clientKey: 'key-pem',
            })
        )
        expect(JSON.stringify(sealed)).not.toContain('ca-pem')
        expect(JSON.stringify(sealed)).not.toContain('key-pem')
        expect(sealed.caCertificate).toMatch(/^enc:v1:/)
        expect(openBuildServer(sealed)).toMatchObject({
            caCertificate: 'ca-pem',
            clientCertificate: 'cert-pem',
            clientKey: 'key-pem',
        })
    })

    it('never exposes a secret in the console read model', () => {
        const sealed = sealBuildServer(
            config({
                caCertificate: 'ca-pem',
                clientCertificate: 'cert-pem',
                clientKey: 'key-pem',
            })
        )
        const view = buildServerView({
            state: 'ready',
            stored: sealed,
            updatedAt: '2026-12-07T10:00:00.000Z',
        })
        expect(view).toMatchObject({
            configured: true,
            hasCaCertificate: true,
            hasClientCertificate: true,
            hasClientKey: true,
        })
        expect(JSON.stringify(view)).not.toMatch(/ca-pem|cert-pem|key-pem/)
        expect(view).not.toHaveProperty('caCertificate')
        expect(view).not.toHaveProperty('clientKey')
    })

    it('reports a malformed stored row instead of pretending it is absent', () => {
        const view = buildServerView({
            state: 'invalid',
            reason: 'The stored document is invalid',
            updatedAt: null,
        })
        expect(view.configured).toBe(true)
        expect(view.configError).toBe('The stored document is invalid')
    })
})

describe('update merge', () => {
    const current = config({
        caCertificate: 'old-ca',
        clientCertificate: 'old-cert',
        clientKey: 'old-key',
    })

    it('keeps an omitted secret, clears null and replaces a string', () => {
        const kept = mergeBuildServerUpdate(current, {
            name: 'builder-2',
            url: 'https://build2.example.com:2376',
        })
        expect(kept.caCertificate).toBe('old-ca')
        const cleared = mergeBuildServerUpdate(current, {
            name: 'builder-2',
            url: 'https://build2.example.com:2376',
            caCertificate: null,
            clientCertificate: null,
            clientKey: null,
        })
        expect(cleared.caCertificate).toBeNull()
        expect(cleared.clientCertificate).toBeNull()
        const replaced = mergeBuildServerUpdate(current, {
            name: 'builder-2',
            url: 'https://build2.example.com:2376',
            clientKey: 'new-key',
        })
        expect(replaced.clientKey).toBe('new-key')
        expect(replaced.clientCertificate).toBe('old-cert')
    })

    it('normalises the URL and drops an empty label', () => {
        const merged = mergeBuildServerUpdate(null, {
            name: 'builder-1',
            url: 'https://build.example.com:2376/',
            label: '   ',
        })
        expect(merged.url).toBe('https://build.example.com:2376')
        expect(merged.label).toBeNull()
        expect(merged.enabled).toBe(false)
        expect(merged.fallbackPolicy).toBe('fail')
    })
})
