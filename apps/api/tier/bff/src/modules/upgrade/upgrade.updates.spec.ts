import { describe, expect, it } from 'vitest'

import {
    buildUpgradeUpdates,
    compareUpgradeVersions,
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
    it('offers stable and beta, newest first, and names the newer releases', () => {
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
                    url: 'https://releases.example/beta/channel-index.json',
                    text: index('next', [
                        { version: '1.3.0-beta.1', notes: ['Preview.'] },
                    ]),
                },
            ],
            sourceUrls: [
                'https://releases.example/stable/channel-index.json',
                'https://releases.example/beta/channel-index.json',
            ],
        })

        const stable = result.channels.find(
            (channel) => channel.channel === 'stable'
        )
        const beta = result.channels.find(
            (channel) => channel.channel === 'beta'
        )

        expect(result.source).toBe('channel-index')
        expect(stable?.latest?.version).toBe('1.2.0')
        expect(stable?.updateAvailable).toBe(true)
        expect(stable?.changelog.map((release) => release.version)).toEqual([
            '1.2.0',
            '1.1.0',
        ])
        expect(stable?.latest?.notes).toEqual(['Safer rollbacks.'])
        expect(beta?.latest?.version).toBe('1.3.0-beta.1')
        expect(beta?.updateAvailable).toBe(true)
        expect(beta?.latest?.channel).toBe('beta')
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
            'No beta release document is configured'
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
        expect(upgradeChannelOfRelease('next')).toBe('beta')
        expect(upgradeChannelOfRelease('beta')).toBe('beta')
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
