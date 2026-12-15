import { describe, expect, it } from 'vitest'

import {
    DECISION_LOG_LIMIT,
    grantConditionJson,
    groupChainNextId,
    parseGrantCondition,
    retentionCutoff,
} from './role.repository'

/**
 * The repository's pure rules: the decision-log window and the JSONB condition a
 * grant carries. The SQL itself is exercised by the migration, not by a fake Drizzle
 * handle; these are the two invariants a writer can get wrong without a database.
 */
describe('role repository helpers', () => {
    describe('retentionCutoff', () => {
        it('prunes nothing while the log is inside the window', () => {
            expect(retentionCutoff(0)).toBeNull()
            expect(retentionCutoff(1)).toBeNull()
            expect(retentionCutoff(DECISION_LOG_LIMIT)).toBeNull()
        })

        it('returns the newest id to delete once the window is exceeded', () => {
            expect(retentionCutoff(DECISION_LOG_LIMIT + 1)).toBe(1)
            expect(retentionCutoff(6123)).toBe(1123)
        })

        it('honours an explicit keep count', () => {
            expect(retentionCutoff(10, 4)).toBe(6)
            expect(retentionCutoff(4, 4)).toBeNull()
        })
    })

    describe('grantConditionJson', () => {
        it('always writes a condition for a deny, even without a typed predicate', () => {
            // The existing `authz_grants` CHECK requires a non-null condition for a deny.
            expect(
                grantConditionJson('deny', null, 'incident lockdown')
            ).toEqual({ reason: 'incident lockdown' })
            expect(grantConditionJson('deny', null, null)).toEqual({
                reason: 'denied',
            })
        })

        it('leaves an unconditional allow untyped', () => {
            expect(grantConditionJson('allow', null, null)).toBeNull()
        })

        it('carries the typed kind and params, with the reason', () => {
            expect(
                grantConditionJson(
                    'deny',
                    { kind: 'time', params: { notAfter: '2026-12-31' } },
                    'freeze'
                )
            ).toEqual({
                notAfter: '2026-12-31',
                kind: 'time',
                reason: 'freeze',
            })
            expect(
                grantConditionJson(
                    'allow',
                    { kind: 'owner', params: { ownerId: 'u1' } },
                    null
                )
            ).toEqual({ ownerId: 'u1', kind: 'owner' })
        })
    })

    describe('parseGrantCondition', () => {
        const emptyRow = {
            conditionJson: null,
            conditionKind: null,
            conditionParams: null,
            conditionReason: null,
        }

        it('keeps a raw jsonb condition with an unknown kind as unknown', () => {
            expect(
                parseGrantCondition({
                    ...emptyRow,
                    conditionJson: { kind: 'geo', region: 'eu' },
                })
            ).toEqual({
                kind: 'unknown',
                params: { region: 'eu', rawKind: 'geo' },
                reason: null,
            })
        })

        it('keeps a reason-only deny as a plain deny (no condition)', () => {
            expect(
                parseGrantCondition({
                    ...emptyRow,
                    conditionJson: { reason: 'incident lockdown' },
                })
            ).toBeNull()
        })

        it('reads the typed sibling row for known kinds', () => {
            expect(
                parseGrantCondition({
                    conditionJson: null,
                    conditionKind: 'ip',
                    conditionParams: { ip: '10.0.0.1' },
                    conditionReason: null,
                })
            ).toEqual({
                kind: 'ip',
                params: { ip: '10.0.0.1' },
                reason: null,
            })
        })
    })

    describe('groupChainNextId', () => {
        it('stops at a project root even when it has a parent above the project', () => {
            expect(
                groupChainNextId({
                    parentId: 'above-project',
                    projectId: 'project-1',
                })
            ).toBeNull()
        })

        it('follows parentId for a group that does not declare a project', () => {
            expect(
                groupChainNextId({ parentId: 'root-group', projectId: null })
            ).toBe('root-group')
        })

        it('stops when a group row is missing or has no parent', () => {
            expect(groupChainNextId(undefined)).toBeNull()
            expect(
                groupChainNextId({ parentId: null, projectId: null })
            ).toBeNull()
        })
    })
})
