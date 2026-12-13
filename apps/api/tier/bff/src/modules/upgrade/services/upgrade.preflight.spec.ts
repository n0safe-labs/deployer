import { describe, expect, it } from 'vitest'

import {
    buildUpgradePreflight,
    migrationFolderMillis,
} from './upgrade.preflight'

import type {
    AppliedMigrationJournal,
    BuildUpgradePreflightInput,
} from './upgrade.preflight'

const TARGET = '20261213092000_0160_upgrade_runs'
const TARGET_MILLIS = Date.UTC(2026, 11, 13, 9, 20, 0)

const release = (schemaGlobal: string | null = TARGET) => ({
    version: '2.0.0',
    channel: 'stable' as const,
    schemaGlobal,
    url: 'https://releases.example/release-manifest.json',
})

const journal = (
    latestMillis: number | null = TARGET_MILLIS,
    applied = 160
): AppliedMigrationJournal => ({
    ok: true,
    applied,
    latestMillis,
})

const input = (
    overrides: Partial<BuildUpgradePreflightInput> = {}
): BuildUpgradePreflightInput => ({
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    targetRelease: release(),
    planImages: [],
    journal: journal(),
    checkedAt: '2026-02-01T00:00:00.000Z',
    ...overrides,
})

const check = (
    result: ReturnType<typeof buildUpgradePreflight>,
    id: 'version' | 'migrations' | 'images' | 'disk'
) => {
    const found = result.checks.find((entry) => entry.id === id)
    if (found === undefined) throw new Error(`missing ${id}`)
    return found
}

describe('migration folder timestamps', () => {
    it('parses the 14-digit prefix as UTC millis', () => {
        expect(migrationFolderMillis(TARGET)).toBe(TARGET_MILLIS)
        expect(migrationFolderMillis('20261213092000')).toBe(TARGET_MILLIS)
    })

    it('refuses a folder without the timestamp prefix', () => {
        expect(migrationFolderMillis('local')).toBeNull()
        expect(migrationFolderMillis('2026_short')).toBeNull()
        expect(migrationFolderMillis('')).toBeNull()
    })
})

describe('the version check', () => {
    it('passes a newer or equal target and fails a downgrade', () => {
        expect(check(buildUpgradePreflight(input()), 'version').outcome).toBe(
            'ok'
        )
        expect(
            check(
                buildUpgradePreflight(
                    input({ currentVersion: '2.0.0', targetVersion: '2.0.0' })
                ),
                'version'
            ).outcome
        ).toBe('ok')
        const downgrade = check(
            buildUpgradePreflight(
                input({ currentVersion: '3.0.0', targetVersion: '2.0.0' })
            ),
            'version'
        )
        expect(downgrade.outcome).toBe('failed')
        expect(downgrade.detail).toContain('does not downgrade')
    })

    it('stays unknown when either version is missing', () => {
        expect(
            check(
                buildUpgradePreflight(input({ targetVersion: null })),
                'version'
            ).outcome
        ).toBe('unknown')
        expect(
            check(
                buildUpgradePreflight(input({ currentVersion: null })),
                'version'
            ).outcome
        ).toBe('unknown')
    })
})

describe('the migration check', () => {
    it('passes when the target schema is newer and says migrations apply', () => {
        const result = check(
            buildUpgradePreflight(
                input({ journal: journal(TARGET_MILLIS - 60_000, 159) })
            ),
            'migrations'
        )
        expect(result.outcome).toBe('ok')
        expect(result.detail).toContain(
            'migrations will apply during the upgrade'
        )
        expect(result.detail).toContain('159 migration(s)')
    })

    it('passes when the target schema equals the newest applied migration', () => {
        const result = check(buildUpgradePreflight(input()), 'migrations')
        expect(result.outcome).toBe('ok')
        expect(result.detail).toContain('no migrations are pending')
    })

    it('fails when the database is ahead of the target release', () => {
        const result = check(
            buildUpgradePreflight(
                input({ journal: journal(TARGET_MILLIS + 60_000) })
            ),
            'migrations'
        )
        expect(result.outcome).toBe('failed')
        expect(result.detail).toContain('backup is newer than the target')
    })

    it('stays unknown when the target document carries no schema', () => {
        const result = check(
            buildUpgradePreflight(input({ targetRelease: release(null) })),
            'migrations'
        )
        expect(result.outcome).toBe('unknown')
        expect(result.detail).toContain('does not record release.schema.global')
    })

    it('stays unknown when no release document names the target', () => {
        const result = check(
            buildUpgradePreflight(input({ targetRelease: null })),
            'migrations'
        )
        expect(result.outcome).toBe('unknown')
        expect(result.detail).toContain('No release document on this channel')
    })

    it('stays unknown when the journal cannot be read', () => {
        const result = check(
            buildUpgradePreflight(
                input({
                    journal: {
                        ok: false,
                        reason: 'relation does not exist',
                    },
                })
            ),
            'migrations'
        )
        expect(result.outcome).toBe('unknown')
        expect(result.detail).toContain('relation does not exist')
    })

    it('stays unknown when the journal is empty, without inventing a count', () => {
        const result = check(
            buildUpgradePreflight(input({ journal: journal(null, 0) })),
            'migrations'
        )
        expect(result.outcome).toBe('ok')
        expect(result.detail).toContain('No migration has been applied')
    })
})

describe('checks the control plane cannot perform', () => {
    it('reports images and disk as unknown, never green', () => {
        const result = buildUpgradePreflight(input())
        expect(check(result, 'images').outcome).toBe('unknown')
        expect(check(result, 'images').detail).toContain('cannot read the node')
        expect(check(result, 'disk').outcome).toBe('unknown')
        expect(check(result, 'disk').detail).toContain(
            'the CLI preflight checks disk'
        )
    })

    it('keeps every check in the report, including unknowns', () => {
        const result = buildUpgradePreflight(input())
        expect(result.checks.map((entry) => entry.id)).toEqual([
            'version',
            'migrations',
            'images',
            'disk',
        ])
    })
})

describe('the ready flag', () => {
    it('is false only when a check failed', () => {
        expect(buildUpgradePreflight(input()).ready).toBe(true)
        expect(
            buildUpgradePreflight(
                input({ currentVersion: '3.0.0', targetVersion: '2.0.0' })
            ).ready
        ).toBe(false)
        expect(
            buildUpgradePreflight(input({ journal: journal(null, 0) })).ready
        ).toBe(true)
    })
})
