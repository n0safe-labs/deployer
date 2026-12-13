import { describe, expect, it } from 'vitest'

import {
    buildUpgradeUpdates,
    compareUpgradeVersions,
    findUpgradeTargetRelease,
    parseUpgradeDocument,
    upgradeChannelOfRelease,
} from './upgrade.updates'

const index = (
    channel: string,
    releases: readonly {
        version: string
        notes?: string[]
        publishedAt?: string
    }[]
): string =>
    JSON.stringify({
        schema: 1,
        channel,
        generatedAt: '2026-01-01T00:00:00.000Z',
        serial: 1,
        releases: releases.map((release) => ({
            version: release.version,
            manifestUrl: `https://releases.example/${release.version}/release-manifest.json`,
            manifestSha256: 'a'.repeat(64),
            publishedAt: release.publishedAt ?? '2026-01-01T00:00:00.000Z',
            yanked: false,
            ...(release.notes === undefined ? {} : { notes: release.notes }),
        })),
        signature: { algorithm: 'ed25519', keyId: 'release', value: 'sig' },
    })

const base = {
    currentVersion: '1.0.0',
    failures: [] as const,
    sourceUrls: ['https://releases.example/stable/channel-index.json'],
    checkedAt: '2026-02-01T00:00:00.000Z',
}

describe('the update check', () => {
    it('offers stable and canary, newest first, and names the newer releases', () => {
        const result = buildUpgradeUpdates({
            ...base,
            documents: [
                {
                    url: base.sourceUrls[0] ?? '',
                    text: index('stable', [
                        { version: '1.1.0', notes: ['Faster releases.'] },
                        { version: '1.2.0', notes: ['Safer rollbacks.'] },
                        { version: '0.9.0', notes: ['Old.'] },
                    ]),
                },
                {
                    url: 'https://releases.example/canary/channel-index.json',
                    text: index('next', [
                        { version: '1.3.0-beta.1', notes: ['Preview.'] },
                    ]),
                },
            ],
            sourceUrls: [
                'https://releases.example/stable/channel-index.json',
                'https://releases.example/canary/channel-index.json',
            ],
        })

        const stable = result.channels.find(
            (channel) => channel.channel === 'stable'
        )
        const canary = result.channels.find(
            (channel) => channel.channel === 'canary'
        )

        expect(result.source).toBe('channel-index')
        expect(stable?.latest?.version).toBe('1.2.0')
        expect(stable?.updateAvailable).toBe(true)
        expect(stable?.changelog.map((release) => release.version)).toEqual([
            '1.2.0',
            '1.1.0',
        ])
        expect(stable?.latest?.notes).toEqual(['Safer rollbacks.'])
        expect(canary?.latest?.version).toBe('1.3.0-beta.1')
        expect(canary?.updateAvailable).toBe(true)
        expect(canary?.latest?.channel).toBe('canary')
    })

    it('reads a single manifest as the one channel it declares', () => {
        const result = buildUpgradeUpdates({
            ...base,
            documents: [
                {
                    url: 'https://releases.example/release-manifest.json',
                    text: JSON.stringify({
                        schema: 1,
                        release: {
                            version: '2.0.0',
                            channel: 'stable',
                            createdAt: '2026-01-01T00:00:00.000Z',
                            notes: ['A major release.'],
                        },
                    }),
                },
            ],
            sourceUrls: ['https://releases.example/release-manifest.json'],
        })

        expect(result.source).toBe('manifest')
        expect(result.channels[0]?.latest?.version).toBe('2.0.0')
        expect(result.channels[0]?.latest?.notes).toEqual(['A major release.'])
        expect(result.channels[1]?.latest).toBeNull()
        expect(result.warnings.join(' ')).toContain(
            'No canary release document is configured'
        )
    })

    it('never calls an unknown running version up to date', () => {
        const result = buildUpgradeUpdates({
            ...base,
            currentVersion: null,
            documents: [
                {
                    url: base.sourceUrls[0] ?? '',
                    text: index('stable', [{ version: '1.2.0' }]),
                },
            ],
        })

        expect(result.channels[0]?.latest?.version).toBe('1.2.0')
        expect(result.channels[0]?.updateAvailable).toBe(false)
        expect(result.warnings.join(' ')).toContain(
            'did not report the running version'
        )
    })

    it('reports no source, an unreadable source and a malformed document', () => {
        const none = buildUpgradeUpdates({
            ...base,
            documents: [],
            sourceUrls: [],
        })
        expect(none.source).toBe('unconfigured')
        expect(none.channels.every((channel) => channel.latest === null)).toBe(
            true
        )

        const unreachable = buildUpgradeUpdates({
            ...base,
            documents: [],
            failures: [
                {
                    url: base.sourceUrls[0] ?? '',
                    reason: 'HTTP 503',
                },
            ],
        })
        expect(unreachable.source).toBe('unreachable')
        expect(unreachable.warnings.join(' ')).toContain('HTTP 503')

        const invalid = buildUpgradeUpdates({
            ...base,
            documents: [
                { url: base.sourceUrls[0] ?? '', text: '{"hello":true}' },
            ],
        })
        expect(invalid.warnings.join(' ')).toContain(
            'neither a channel index nor a release manifest'
        )
    })

    it('says when a release carries no notes instead of inventing them', () => {
        const result = buildUpgradeUpdates({
            ...base,
            documents: [
                {
                    url: base.sourceUrls[0] ?? '',
                    text: index('stable', [{ version: '1.2.0' }]),
                },
            ],
        })

        expect(result.channels[0]?.latest?.notes).toEqual([])
        expect(result.warnings.join(' ')).toContain(
            'carries no changelog notes'
        )
    })
})

describe('release vocabulary', () => {
    it('maps the release tooling channel names to the screen channels', () => {
        expect(upgradeChannelOfRelease('stable')).toBe('stable')
        expect(upgradeChannelOfRelease('next')).toBe('canary')
        expect(upgradeChannelOfRelease('canary')).toBe('canary')
        expect(upgradeChannelOfRelease('beta')).toBe('canary')
        expect(upgradeChannelOfRelease('nightly')).toBeNull()
        expect(upgradeChannelOfRelease('dev')).toBeNull()
    })

    it('parses a channel index and skips a yanked release', () => {
        const parsed = parseUpgradeDocument(
            JSON.stringify({
                channel: 'stable',
                releases: [
                    { version: '1.1.0' },
                    { version: '1.0.0', yanked: true },
                ],
            })
        )

        expect(parsed?.channel).toBe('stable')
        expect(parsed?.releases.map((release) => release.version)).toEqual([
            '1.1.0',
        ])
        expect(parsed?.schemaGlobal).toBeNull()
    })

    it('carries release.schema.global from a manifest and prefers it for the target', () => {
        const parsed = parseUpgradeDocument(
            JSON.stringify({
                schema: 1,
                release: {
                    version: '2.0.0',
                    channel: 'stable',
                    schema: {
                        local: 160,
                        global: '20261213092000_0160_upgrade_runs',
                        minAppVersion: '1.0.0',
                    },
                },
            })
        )

        expect(parsed?.schemaGlobal).toBe('20261213092000_0160_upgrade_runs')
        expect(
            findUpgradeTargetRelease(
                [
                    {
                        url: 'https://releases.example/canary/index.json',
                        text: index('next', [{ version: '2.1.0' }]),
                    },
                    {
                        url: 'https://releases.example/stable/index.json',
                        text: index('stable', [{ version: '2.0.0' }]),
                    },
                    {
                        url: 'https://releases.example/stable/manifest.json',
                        text: JSON.stringify({
                            schema: 1,
                            release: {
                                version: '2.0.0',
                                channel: 'stable',
                                schema: {
                                    local: 160,
                                    global: '20261213092000_0160_upgrade_runs',
                                    minAppVersion: '1.0.0',
                                },
                            },
                        }),
                    },
                ],
                'stable',
                '2.0.0'
            )?.schemaGlobal
        ).toBe('20261213092000_0160_upgrade_runs')
    })

    it('picks the newest release on the channel when no target is named', () => {
        const target = findUpgradeTargetRelease(
            [
                {
                    url: 'https://releases.example/stable/index.json',
                    text: index('stable', [
                        { version: '1.1.0' },
                        { version: '1.2.0' },
                    ]),
                },
            ],
            'stable',
            null
        )
        expect(target).toMatchObject({
            version: '1.2.0',
            schemaGlobal: null,
        })
    })

    it('orders semver, including prereleases', () => {
        expect(compareUpgradeVersions('1.2.0', '1.1.9')).toBeGreaterThan(0)
        expect(
            compareUpgradeVersions('1.2.0-beta.2', '1.2.0-beta.1')
        ).toBeGreaterThan(0)
        expect(compareUpgradeVersions('1.2.0', '1.2.0-beta.1')).toBeGreaterThan(
            0
        )
        expect(compareUpgradeVersions('1.2.0', '1.2.0')).toBe(0)
    })
})
