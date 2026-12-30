import { describe, expect, it } from 'vitest'

import { extensionManifestSchema, parseExtensionManifest } from './manifest'

function validManifest() {
    return {
        manifestVersion: 1,
        id: 'deployer.ntfy',
        name: 'ntfy notifications',
        version: '1.0.0',
        publisher: {
            id: 'deployer',
            displayName: 'Deployer',
            homepage: 'https://deployer.dev',
        },
        description: 'Deliver platform notifications to an ntfy topic.',
        license: 'Apache-2.0',
        engines: { platform: '^1.4.0', protocol: 1 },
        kinds: ['notification-channel'],
        runs: {
            class: 'webhook',
            endpoint: 'https://ntfy.sh',
            signingKeyId: 'deployer-first-party',
        },
        access: {
            permissions: ['settings:manage'],
            scopes: ['platform', 'project'],
            egress: ['ntfy.sh', '*.ntfy.example.com'],
            secrets: ['token'],
        },
        config: {
            version: 1,
            fields: [
                {
                    key: 'serverUrl',
                    section: 'operations',
                    label: 'Server URL',
                    hint: 'The ntfy server origin.',
                    control: {
                        type: 'text',
                        format: 'url-pattern',
                        placeholder: 'https://ntfy.example.com',
                    },
                    checks: [
                        {
                            code: 'check_failed',
                            message: 'A server URL is required.',
                            when: { op: 'falsy', key: 'serverUrl' },
                        },
                    ],
                },
                {
                    key: 'topic',
                    label: 'Topic',
                    type: 'text',
                },
            ],
            optionSources: [
                {
                    id: 'servers',
                    kind: 'provider',
                    label: 'Servers',
                },
            ],
        },
        contributions: {
            notificationChannels: [
                {
                    id: 'ntfy',
                    label: 'ntfy',
                    description: 'Post notifications to an ntfy topic.',
                    scopes: ['platform', 'project'],
                    fields: [
                        {
                            key: 'topic',
                            section: 'operations',
                            label: 'Topic',
                            hint: 'The ntfy topic name.',
                            control: {
                                type: 'text',
                                format: 'slug',
                                maxLength: 64,
                            },
                        },
                    ],
                },
            ],
        },
        marketing: {
            summary: 'Deliver notifications to ntfy.',
            screenshots: ['https://deployer.dev/ntfy.png'],
            categories: ['notifications'],
        },
    }
}

describe('extension manifest schema', () => {
    it('parses a complete manifest and fills defaults', () => {
        const parsed = parseExtensionManifest(validManifest())

        expect(parsed.id).toBe('deployer.ntfy')
        expect(parsed.runs).toEqual({
            class: 'webhook',
            endpoint: 'https://ntfy.sh',
            signingKeyId: 'deployer-first-party',
        })
        expect(parsed.contributions.builders).toEqual([])
        expect(parsed.contributions.runners).toEqual([])
        expect(parsed.contributions.panels).toEqual([])
        expect(parsed.contributions.notificationChannels[0]?.scopes).toEqual([
            'platform',
            'project',
        ])
        expect(parsed.config.fields).toHaveLength(2)
        expect(parsed.marketing?.categories).toEqual(['notifications'])
    })

    it('fills webhook/access/config/contribution defaults', () => {
        const raw = validManifest()
        const parsed = extensionManifestSchema.parse({
            ...raw,
            access: {},
            config: { version: 1 },
            contributions: {},
            marketing: undefined,
        })

        expect(parsed.access).toEqual({
            permissions: [],
            scopes: [],
            egress: [],
            secrets: [],
        })
        expect(parsed.config.fields).toEqual([])
        expect(parsed.config.optionSources).toEqual([])
        expect(parsed.contributions.deployHooks).toEqual([])
        expect(parsed.marketing).toBeUndefined()
    })

    it('parses a worker manifest with resource and healthcheck defaults', () => {
        const parsed = parseExtensionManifest({
            ...validManifest(),
            kinds: ['notification-channel'],
            runs: {
                class: 'worker',
                image: `ghcr.io/acme/ext@sha256:${'a'.repeat(64)}`,
                healthcheck: { kind: 'http', port: 8080, path: '/health' },
                resources: {},
            },
            contributions: {},
        })

        if (parsed.runs.class !== 'worker') throw new Error('expected worker')
        expect(parsed.runs.placement).toBe('mesh-wide')
        expect(parsed.runs.healthcheck.intervalSeconds).toBe(15)
        expect(parsed.runs.healthcheck.timeoutSeconds).toBe(5)
        expect(parsed.runs.resources.cpuShares).toBe(256)
        expect(parsed.runs.resources.memoryLimitBytes).toBe(128 * 1024 * 1024)
    })

    it('accepts a scoped or bare in-process entry', () => {
        for (const entry of [
            '@deployer/ext-buildpacks',
            'my-extension-entry',
        ]) {
            const parsed = parseExtensionManifest({
                ...validManifest(),
                runs: { class: 'in-process', entry },
            })
            expect(parsed.runs).toEqual({ class: 'in-process', entry })
        }
        expect(() =>
            parseExtensionManifest({
                ...validManifest(),
                runs: { class: 'in-process', entry: '../evil' },
            })
        ).toThrow()
    })

    it.each([
        ['wrong manifestVersion', { manifestVersion: 2 }],
        ['missing engines', { engines: undefined }],
        ['unknown kind', { kinds: ['not-a-kind'] }],
        ['bad id', { id: 'Deployer.ntfy' }],
        ['single-label id', { id: 'deployer' }],
        ['bad semver', { version: '1.0' }],
        [
            'http webhook endpoint',
            { runs: { class: 'webhook', endpoint: 'http://ntfy.sh' } },
        ],
        ['unknown top-level key', { database: 'postgres://host/db' }],
        [
            'tag-pinned worker image',
            {
                runs: {
                    class: 'worker',
                    image: 'ghcr.io/acme/ext:latest',
                    healthcheck: { kind: 'tcp', port: 9000 },
                    resources: {},
                },
            },
        ],
        [
            'missing healthcheck',
            {
                runs: {
                    class: 'worker',
                    image: `ghcr.io/acme/ext@sha256:${'a'.repeat(64)}`,
                    resources: {},
                },
            },
        ],
        [
            'invalid panel block',
            {
                contributions: {
                    panels: [
                        {
                            id: 'panel',
                            label: 'Panel',
                            icon: 'activity',
                            route: '/extensions/panel',
                            view: {
                                blocks: [
                                    {
                                        type: 'iframe',
                                        procedure: 'x.y',
                                    },
                                ],
                            },
                        },
                    ],
                },
            },
        ],
        [
            'duplicate contribution ids',
            {
                contributions: {
                    builders: [
                        { id: 'same', label: 'One' },
                        { id: 'same', label: 'Two' },
                    ],
                },
            },
        ],
        [
            'worker with middleware kind',
            {
                runs: {
                    class: 'worker',
                    image: `ghcr.io/acme/ext@sha256:${'a'.repeat(64)}`,
                    healthcheck: { kind: 'tcp', port: 9000 },
                    resources: {},
                },
                contributions: {
                    middlewareKinds: [
                        {
                            id: 'headers',
                            label: 'Headers',
                            version: 1,
                            traefikKey: 'headers',
                            phase: 2,
                        },
                    ],
                },
            },
        ],
    ])('rejects %s', (_label, override) => {
        expect(() =>
            parseExtensionManifest({ ...validManifest(), ...override })
        ).toThrow()
    })

    it('exposes safeParse on the schema', () => {
        const result = extensionManifestSchema.safeParse({
            ...validManifest(),
            id: 'bad',
        })
        expect(result.success).toBe(false)
    })
})
