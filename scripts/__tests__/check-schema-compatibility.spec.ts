import { describe, expect, it } from 'vitest'

import { evaluatePrePullSchemaGate } from '../check-schema-compatibility'

const MIGRATION_0393 = '20261216023400_0393_cluster_setup'
const MIGRATION_0394 = '20261216023500_0394_cluster_next'
const MIGRATION_0395 = '20261216023600_0395_cluster_later'

describe('evaluatePrePullSchemaGate', () => {
    const okInput = {
        currentVersion: '1.0.0',
        currentSchema: MIGRATION_0393,
        targetVersion: '1.1.0',
        targetSchema: MIGRATION_0394,
        requiredAppVersion: '1.0.0',
        clusterSchema: MIGRATION_0393,
    }

    it('passes a compatible N -> N+1 move within the cluster consensus', () => {
        expect(evaluatePrePullSchemaGate(okInput)).toEqual({ ok: true })
    })

    it('refuses missing inputs as SCHEMA_STATE_UNKNOWN, never healthy', () => {
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                targetVersion: '',
                currentSchema: undefined as unknown as string,
            })
        ).toMatchObject({
            ok: false,
            code: 'SCHEMA_STATE_UNKNOWN',
        })
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                requiredAppVersion: undefined,
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_STATE_UNKNOWN' })
    })

    it('refuses a target schema behind cluster consensus with SCHEMA_BEHIND', () => {
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                clusterSchema: MIGRATION_0395,
            })
        ).toMatchObject({
            ok: false,
            code: 'SCHEMA_BEHIND',
            dependency: 'cluster-migration-state',
        })
    })

    it('refuses downgrades with SCHEMA_INCOMPATIBLE', () => {
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                currentVersion: '1.1.0',
                targetVersion: '1.0.0',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_INCOMPATIBLE' })
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                currentSchema: MIGRATION_0394,
                targetSchema: MIGRATION_0393,
                clusterSchema: MIGRATION_0393,
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_INCOMPATIBLE' })
    })

    it('refuses minor jumps over N-1 and major mismatch as SCHEMA_INCOMPATIBLE', () => {
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                targetVersion: '1.2.0',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_INCOMPATIBLE' })
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                targetVersion: '2.0.0',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_INCOMPATIBLE' })
    })

    it('refuses current app version below target minAppVersion with SCHEMA_BEHIND', () => {
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                requiredAppVersion: '1.1.0',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_BEHIND' })
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                requiredAppVersion: undefined,
                minAppVersion: '1.1.0',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_BEHIND' })
    })

    it('refuses unparseable schema or semver values as SCHEMA_INCOMPATIBLE', () => {
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                targetSchema: 'cluster_next',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_INCOMPATIBLE' })
        expect(
            evaluatePrePullSchemaGate({
                ...okInput,
                targetVersion: 'next',
            })
        ).toMatchObject({ ok: false, code: 'SCHEMA_INCOMPATIBLE' })
    })
})
