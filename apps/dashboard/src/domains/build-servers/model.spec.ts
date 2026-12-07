import { describe, expect, it } from 'vitest'

import type {
    BuildServerConfigView,
    BuildServerStatus,
} from '@deployer/bff-contracts'

import {
    buildServerCapacityLabel,
    buildServerDraft,
    buildServerDraftErrors,
    buildServerFallbackLabel,
    buildServerInsecureWarning,
    buildServerRegistryWarning,
    buildServerStatusTone,
    buildServerStatusWord,
    buildServerTestSummary,
    buildServerUpdateFromDraft,
} from './model'

const view = (
    overrides: Partial<BuildServerConfigView> = {}
): BuildServerConfigView => ({
    configured: true,
    enabled: true,
    name: 'builder-1',
    url: 'https://build.example.com:2376',
    allowInsecure: false,
    concurrency: 2,
    fallbackPolicy: 'fail',
    label: 'hetzner-1',
    hasCaCertificate: true,
    hasClientCertificate: true,
    hasClientKey: true,
    configError: null,
    updatedAt: '2026-12-07T10:00:00.000Z',
    ...overrides,
})

const status = (
    overrides: Partial<BuildServerStatus> = {}
): BuildServerStatus => ({
    configured: true,
    enabled: true,
    name: 'builder-1',
    label: null,
    url: 'https://build.example.com:2376',
    allowInsecure: false,
    reachable: true,
    serverVersion: '27.0.0',
    os: 'Ubuntu',
    arch: 'x86_64',
    containers: 3,
    images: 4,
    capacity: { concurrency: 2, inUse: 1, available: 1 },
    fallbackPolicy: 'fail',
    registryConfigured: true,
    registryPrefix: 'registry.example.com/team',
    lastError: null,
    checkedAt: '2026-12-07T10:00:00.000Z',
    ...overrides,
})

describe('build-server form model', () => {
    it('seeds the form with no secret material but keeps the saved flags', () => {
        const draft = buildServerDraft(view())
        expect(draft).toMatchObject({
            enabled: true,
            name: 'builder-1',
            url: 'https://build.example.com:2376',
            concurrency: '2',
            hasCaCertificate: true,
            hasClientCertificate: true,
            hasClientKey: true,
            caCertificate: '',
            clearTlsMaterial: false,
        })
    })

    it('refuses an http URL unless the insecure opt-in is set', () => {
        const draft = {
            ...buildServerDraft(view()),
            url: 'http://10.0.0.8:2375',
        }
        expect(buildServerDraftErrors(draft).url).toMatch(/must use https/)
        expect(
            buildServerDraftErrors({ ...draft, allowInsecure: true }).url
        ).toBeUndefined()
    })

    it('validates the name, label and concurrency bounds', () => {
        expect(
            buildServerDraftErrors({
                ...buildServerDraft(view()),
                name: ' ',
                label: 'x'.repeat(121),
                concurrency: '0',
            })
        ).toMatchObject({
            name: expect.any(String),
            label: expect.any(String),
            concurrency: expect.any(String),
        })
        expect(
            buildServerDraftErrors({
                ...buildServerDraft(view()),
                concurrency: '11',
            }).concurrency
        ).toMatch(/1 to 10/)
    })

    it('requires a new certificate and key together when no saved pair exists', () => {
        const errors = buildServerDraftErrors({
            ...buildServerDraft(
                view({
                    hasClientCertificate: false,
                    hasClientKey: false,
                })
            ),
            clientCertificate: '-----BEGIN CERTIFICATE-----',
        })
        expect(errors.clientKey).toMatch(/together/)
    })

    it('sends only the fields it changed and omits blank secrets (keep)', () => {
        const update = buildServerUpdateFromDraft(
            buildServerDraft(view({ url: 'https://build.example.com:2376/' }))
        )
        expect(update).toMatchObject({
            enabled: true,
            name: 'builder-1',
            url: 'https://build.example.com:2376',
            concurrency: 2,
            label: 'hetzner-1',
        })
        expect(update).not.toHaveProperty('caCertificate')
        expect(update).not.toHaveProperty('clientKey')
    })

    it('clears all three secrets when remove is chosen', () => {
        const update = buildServerUpdateFromDraft({
            ...buildServerDraft(view()),
            clearTlsMaterial: true,
        })
        expect(update).toMatchObject({
            caCertificate: null,
            clientCertificate: null,
            clientKey: null,
        })
    })

    it('returns null while the draft is invalid', () => {
        expect(
            buildServerUpdateFromDraft({
                ...buildServerDraft(view()),
                name: '',
            })
        ).toBeNull()
    })
})

describe('build-server status model', () => {
    it('maps reachability and enabled state to one status word and tone', () => {
        expect(buildServerStatusWord(status())).toBe('Reachable')
        expect(buildServerStatusTone(status())).toBe('live')
        expect(buildServerStatusWord(status({ reachable: false }))).toBe(
            'Unreachable'
        )
        expect(buildServerStatusTone(status({ reachable: false }))).toBe(
            'fault'
        )
        expect(buildServerStatusWord(status({ enabled: false }))).toBe(
            'Disabled'
        )
        expect(buildServerStatusWord(status({ configured: false }))).toBe(
            'Not configured'
        )
        expect(
            buildServerStatusWord(
                status({ reachable: false, lastError: 'connection refused' })
            )
        ).toBe('Error')
        expect(
            buildServerStatusTone(
                status({ reachable: false, lastError: 'connection refused' })
            )
        ).toBe('fault')
    })

    it('says the remote build will be refused when no registry is configured', () => {
        expect(buildServerRegistryWarning(status())).toBeNull()
        expect(
            buildServerRegistryWarning(status({ registryConfigured: false }))
        ).toMatch(/REFUSE/)
        expect(
            buildServerRegistryWarning(
                status({ registryConfigured: false, enabled: false })
            )
        ).toMatch(/Before a remote build/)
    })

    it('spells out capacity and the fallback policy', () => {
        expect(buildServerCapacityLabel(status())).toBe('1 of 2 slots in use')
        expect(buildServerCapacityLabel(status({ configured: false }))).toBe(
            'Not configured'
        )
        expect(buildServerFallbackLabel('fail')).toBe('Fail the build')
        expect(buildServerFallbackLabel('local')).toBe(
            'Build locally on the deploy node'
        )
    })

    it('summarises a probe without a secret', () => {
        expect(
            buildServerTestSummary({
                reachable: true,
                serverVersion: '27.0.0',
                os: 'Ubuntu',
                arch: 'x86_64',
                containers: 1,
                images: 2,
                error: null,
                url: 'https://build.example.com:2376',
                testedAt: '2026-12-07T10:00:00.000Z',
            })
        ).toBe('Connected to Docker 27.0.0 (Ubuntu/x86_64)')
        expect(
            buildServerTestSummary({
                reachable: false,
                serverVersion: null,
                os: null,
                arch: null,
                containers: null,
                images: null,
                error: 'connection refused',
                url: 'https://build.example.com:2376',
                testedAt: '2026-12-07T10:00:00.000Z',
            })
        ).toBe('Connection failed: connection refused')
    })

    it('warns explicitly about the insecure HTTP opt-in', () => {
        const draft = {
            ...buildServerDraft(view()),
            url: 'http://10.0.0.8:2375',
            allowInsecure: true,
        }
        expect(buildServerInsecureWarning(draft)).toMatch(/Plain HTTP/)
        expect(
            buildServerInsecureWarning({ ...draft, allowInsecure: false })
        ).toBeNull()
        // An HTTPS URL is secure even if the opt-in switches stayed on.
        expect(
            buildServerInsecureWarning({
                ...buildServerDraft(view()),
                allowInsecure: true,
            })
        ).toBeNull()
    })
})
