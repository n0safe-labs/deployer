import { describe, expect, it } from 'vitest'

import {
    SCHEMA_AHEAD,
    SCHEMA_BEHIND,
    SCHEMA_INCOMPATIBLE,
    SCHEMA_STATE_UNKNOWN,
    buildCompatibilityMatrix,
    compareSchemaVersions,
    compareSemverLoose,
    evaluateSchemaCompatibility,
    parseMigrationVersion,
} from './schema-compatibility.rules'

const MIGRATION_0384 = '20261216022500_0384_audit_org_attribution'
const MIGRATION_0393 = '20261216023400_0393_cluster_setup'
const MIGRATION_0394 = '20261216023500_0394_next'
const MIGRATION_0395 = '20261216023600_0395_next'

describe('schema version ordering', () => {
    it('orders migration folder ids by their 14-digit timestamp prefix', () => {
        expect(compareSchemaVersions(MIGRATION_0384, MIGRATION_0393)).toBe(-1)
        expect(compareSchemaVersions(MIGRATION_0393, MIGRATION_0384)).toBe(1)
        expect(compareSchemaVersions(MIGRATION_0393, MIGRATION_0393)).toBe(0)
    })

    it('returns null for missing or unparseable migration prefixes', () => {
        expect(
            compareSchemaVersions('0393_cluster_setup', MIGRATION_0393)
        ).toBeNull()
        expect(compareSchemaVersions('', MIGRATION_0393)).toBeNull()
        expect(
            compareSchemaVersions('20261216023400', MIGRATION_0393)
        ).toBeNull()
        expect(
            compareSchemaVersions('not-a-version', 'not-a-version')
        ).toBeNull()
    })

    it('requires exactly 14 ASCII digits followed by an underscore', () => {
        const invalid = [
            '2026121602340_short',
            '202612160234000_long',
            '20261216023400x_extra',
            '2026121602340_extra',
            'abcd1216023400_letters',
            '2026121602340a_digit',
            '２０２６１２１６０２３４００_fullwidth',
            '20261216023400-no-underscore',
            '_20261216023400_leading',
        ]
        for (const value of invalid) {
            expect(parseMigrationVersion(value)).toBeNull()
            expect(compareSchemaVersions(value, MIGRATION_0393)).toBeNull()
            expect(compareSchemaVersions(MIGRATION_0393, value)).toBeNull()
        }
    })

    it('rejects impossible calendar components and all-zero timestamps', () => {
        const impossible = [
            '00000000000000_zero',
            '20261301000000_month_13',
            '20260001000000_month_00',
            '20261232000000_day_32',
            '20261200000000_day_00',
            '20260230000000_feb_30',
            '20260229000000_non_leap_2026',
            '19000229000000_century_non_leap',
            '20261216250000_hour_25',
            '20261216026000_minute_60',
            '20261216023460_second_60',
        ]
        for (const value of impossible) {
            expect(parseMigrationVersion(value)).toBeNull()
            expect(compareSchemaVersions(value, MIGRATION_0393)).toBeNull()
        }
    })

    it('accepts boundary valid UTC timestamps and leap days', () => {
        const valid = [
            '00010101000000_year_1',
            '20240229000000_leap_2024',
            '20000229000000_century_leap_2000',
            '20261216023400_valid',
            '99991231235959_max',
        ]
        for (const value of valid) {
            expect(parseMigrationVersion(value)).not.toBeNull()
            expect(compareSchemaVersions(value, value)).toBe(0)
        }
        expect(
            compareSchemaVersions(
                '20240229000000_first',
                '20240229000000_second'
            )
        ).toBe(-1)
        expect(
            compareSchemaVersions(
                '20240229000000_second',
                '20240229000000_first'
            )
        ).toBe(1)
        expect(
            compareSchemaVersions(
                '20240229000000_alpha',
                '20240229000000_alpha'
            )
        ).toBe(0)
    })

    it('maps strict parser failures to compatibility refusals and matrix unavailability', () => {
        const base = {
            localSchemaVersion: MIGRATION_0393,
            clusterSchemaVersion: MIGRATION_0393,
            appVersion: '1.2.0',
            requiredAppVersion: '1.0.0',
            mode: 'join' as const,
        }
        expect(
            evaluateSchemaCompatibility({
                ...base,
                localSchemaVersion: '20261301999999_bad_local',
            })
        ).toMatchObject({
            compatible: false,
            code: SCHEMA_INCOMPATIBLE,
            dependency: 'schema-version-writer',
        })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                clusterSchemaVersion: '20261232000000_bad_cluster',
            })
        ).toMatchObject({
            compatible: false,
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'cluster-migration-state',
        })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                mode: 'upgrade',
                targetSchemaVersion: '2026121602340_short',
                currentVersion: '1.0.0',
                targetVersion: '1.1.0',
            })
        ).toMatchObject({
            compatible: false,
            code: SCHEMA_INCOMPATIBLE,
        })
        expect(
            buildCompatibilityMatrix({
                clusterState: {
                    clusterSchemaVersion: '20261301999999_bad_cluster',
                    requiredAppVersion: '1.0.0',
                },
                nodes: [
                    {
                        nodeId: 'node-a',
                        schemaVersion: MIGRATION_0393,
                        appVersion: '1.0.0',
                    },
                ],
            })
        ).toMatchObject({
            available: false,
            reason: 'cluster_migration_state_invalid',
            dependency: 'cluster-migration-state',
        })
        const matrix = buildCompatibilityMatrix({
            clusterState: {
                clusterSchemaVersion: MIGRATION_0393,
                requiredAppVersion: '1.0.0',
            },
            nodes: [
                {
                    nodeId: 'node-impossible',
                    schemaVersion: '20260000000000_zero',
                    appVersion: '1.0.0',
                },
            ],
        })
        expect(matrix.available).toBe(true)
        if (matrix.available) {
            expect(matrix.rows[0]).toMatchObject({
                status: 'unknown',
                code: SCHEMA_INCOMPATIBLE,
            })
        }
    })
})

describe('compareSemverLoose', () => {
    it('compares numeric segments, not lexical strings', () => {
        expect(compareSemverLoose('1.2.0', '1.10.0')).toBe(-1)
        expect(compareSemverLoose('1.10.0', '1.2.0')).toBe(1)
        expect(compareSemverLoose('1.2.3', '1.2.3')).toBe(0)
        expect(compareSemverLoose('v1.2', '1.2.0')).toBe(0)
        expect(compareSemverLoose('1.2.3-beta.1', '1.2.3')).toBe(0)
    })

    it('returns null for unparseable app versions', () => {
        expect(compareSemverLoose('next', '1.0.0')).toBeNull()
        expect(compareSemverLoose('1.0.0', '')).toBeNull()
        expect(compareSemverLoose('1.x.0', '1.0.0')).toBeNull()
    })
})

describe('evaluateSchemaCompatibility join/readiness', () => {
    const base = {
        localSchemaVersion: MIGRATION_0393,
        clusterSchemaVersion: MIGRATION_0393,
        appVersion: '1.2.0',
        requiredAppVersion: '1.0.0',
        mode: 'join' as const,
    }

    it('accepts an equal schema version and sufficient app version', () => {
        expect(evaluateSchemaCompatibility(base)).toEqual({ compatible: true })
        expect(
            evaluateSchemaCompatibility({ ...base, mode: 'readiness' })
        ).toEqual({
            compatible: true,
        })
    })

    it('refuses missing cluster state with dependency and manual path', () => {
        const verdict = evaluateSchemaCompatibility({
            ...base,
            clusterSchemaVersion: undefined,
        })
        expect(verdict).toMatchObject({
            compatible: false,
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'cluster-migration-state',
            manualPath:
                'docs/feature-wave/I06-integration.md#migration-compatibility',
        })
    })

    it('refuses unparseable local or cluster schema versions', () => {
        expect(
            evaluateSchemaCompatibility({
                ...base,
                localSchemaVersion: 'bad-schema',
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                clusterSchemaVersion: 'bad-cluster',
            })
        ).toMatchObject({
            compatible: false,
            code: SCHEMA_STATE_UNKNOWN,
            dependency: 'cluster-migration-state',
        })
    })

    it('reports SCHEMA_BEHIND and SCHEMA_AHEAD for schema skew', () => {
        expect(
            evaluateSchemaCompatibility({
                ...base,
                localSchemaVersion: MIGRATION_0384,
                clusterSchemaVersion: MIGRATION_0393,
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_BEHIND })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                localSchemaVersion: MIGRATION_0394,
                clusterSchemaVersion: MIGRATION_0393,
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_AHEAD })
    })

    it('refuses an app version below the required floor', () => {
        expect(
            evaluateSchemaCompatibility({ ...base, appVersion: '0.9.9' })
        ).toMatchObject({ compatible: false, code: SCHEMA_BEHIND })
    })

    it('refuses unparseable semver when comparing app versions', () => {
        expect(
            evaluateSchemaCompatibility({ ...base, appVersion: 'latest' })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
    })

    it('accepts N-1 only when allowed, matching previousSchemaVersion and app floor satisfied', () => {
        const nMinusOne = {
            ...base,
            localSchemaVersion: MIGRATION_0384,
            clusterSchemaVersion: MIGRATION_0393,
            previousSchemaVersion: MIGRATION_0384,
            allowNMinusOne: true,
        }
        expect(evaluateSchemaCompatibility(nMinusOne)).toEqual({
            compatible: true,
        })
        expect(
            evaluateSchemaCompatibility({ ...nMinusOne, allowNMinusOne: false })
        ).toMatchObject({ compatible: false, code: SCHEMA_BEHIND })
        expect(
            evaluateSchemaCompatibility({
                ...nMinusOne,
                previousSchemaVersion: MIGRATION_0395,
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_BEHIND })
        expect(
            evaluateSchemaCompatibility({ ...nMinusOne, appVersion: '0.5.0' })
        ).toMatchObject({ compatible: false, code: SCHEMA_BEHIND })
    })
})

describe('evaluateSchemaCompatibility upgrade', () => {
    const base = {
        localSchemaVersion: MIGRATION_0393,
        clusterSchemaVersion: MIGRATION_0393,
        targetSchemaVersion: MIGRATION_0394,
        appVersion: '1.1.0',
        requiredAppVersion: '1.0.0',
        currentVersion: '1.0.0',
        targetVersion: '1.1.0',
        mode: 'upgrade' as const,
    }

    it('accepts a compatible N -> N+1 upgrade', () => {
        expect(evaluateSchemaCompatibility(base)).toEqual({ compatible: true })
    })

    it('refuses a target schema older than the current schema with SCHEMA_AHEAD', () => {
        expect(
            evaluateSchemaCompatibility({
                ...base,
                targetSchemaVersion: MIGRATION_0384,
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_AHEAD })
    })

    it('refuses downgrade, major mismatch and minor jump > 1 as SCHEMA_INCOMPATIBLE', () => {
        expect(
            evaluateSchemaCompatibility({
                ...base,
                currentVersion: '1.2.0',
                targetVersion: '1.1.0',
                appVersion: '1.1.0',
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                appVersion: '2.0.0',
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                currentVersion: '1.0.0',
                targetVersion: '1.2.0',
                appVersion: '1.2.0',
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
    })

    it('uses appVersion/requiredAppVersion as the release pair when explicit versions are absent', () => {
        expect(
            evaluateSchemaCompatibility({
                ...base,
                currentVersion: undefined,
                targetVersion: undefined,
                appVersion: '1.1.0',
                requiredAppVersion: '1.0.0',
            })
        ).toEqual({ compatible: true })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                currentVersion: undefined,
                targetVersion: undefined,
                appVersion: '1.2.0',
                requiredAppVersion: '1.0.0',
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
        expect(
            evaluateSchemaCompatibility({
                ...base,
                currentVersion: undefined,
                targetVersion: undefined,
                appVersion: '1.0.0',
                requiredAppVersion: '1.1.0',
            })
        ).toMatchObject({ compatible: false, code: SCHEMA_INCOMPATIBLE })
    })
})

describe('buildCompatibilityMatrix', () => {
    it('returns unavailable when cluster migration state is missing', () => {
        expect(
            buildCompatibilityMatrix({
                clusterState: null,
                nodes: [
                    {
                        nodeId: 'node-a',
                        schemaVersion: MIGRATION_0393,
                        appVersion: '1.0.0',
                    },
                ],
            })
        ).toEqual({
            available: false,
            reason: 'cluster_migration_state_missing',
            dependency: 'cluster-migration-state',
            manualPath:
                'docs/feature-wave/I06-integration.md#migration-compatibility',
        })
    })

    it('marks compatible, behind, ahead and unknown rows without inventing missing state', () => {
        const result = buildCompatibilityMatrix({
            clusterState: {
                clusterSchemaVersion: MIGRATION_0393,
                requiredAppVersion: '1.0.0',
            },
            nodes: [
                {
                    nodeId: 'node-ok',
                    schemaVersion: MIGRATION_0393,
                    appVersion: '1.2.0',
                },
                {
                    nodeId: 'node-behind',
                    schemaVersion: MIGRATION_0384,
                    appVersion: '1.2.0',
                },
                {
                    nodeId: 'node-ahead',
                    schemaVersion: MIGRATION_0394,
                    appVersion: '1.2.0',
                },
                {
                    nodeId: 'node-bad',
                    schemaVersion: 'garbage',
                    appVersion: '1.2.0',
                },
            ],
        })
        expect(result.available).toBe(true)
        if (!result.available) return
        expect(result.rows).toMatchObject([
            { nodeId: 'node-ok', status: 'compatible' },
            {
                nodeId: 'node-behind',
                status: 'SCHEMA_BEHIND',
                code: SCHEMA_BEHIND,
            },
            {
                nodeId: 'node-ahead',
                status: 'SCHEMA_AHEAD',
                code: SCHEMA_AHEAD,
            },
            {
                nodeId: 'node-bad',
                status: 'unknown',
                code: SCHEMA_INCOMPATIBLE,
            },
        ])
    })
})
