import { describe, expect, it } from 'vitest'

import {
    AUTHZ_TABLES,
    mayRead,
    mayWrite,
} from '@deployer/nest-schema/ownership/table-ownership'

import { killSwitchFrom, modeForArea, parseAuthzModeRows } from './area-modes'
import {
    authzBootViolations,
    installAuthzBootReadiness,
} from './boot-invariant'
import { parseAuthzRecoverArgs, planOwnerRecovery } from './recovery'

/**
 * The policy-writer and rollout invariants (`AUTHZ-019`, `AUTHZ-020`, `SEC-081`).
 *
 * Each case is the NEGATIVE half of a control: a second writer is refused, an invalid flag is ignored rather than
 * guessed, the kill switch never becomes `off`, and a boot without an owner is reported instead of passing.
 */
describe('authz table ownership', () => {
    it('claims every policy table for identity', () => {
        const tables = AUTHZ_TABLES.map((entry) => entry.table)
        // Membership rather than an exact list: the catalogue/grants tables are landing in another change, and a new
        // policy table must not be able to arrive without this test seeing it — the writer assertion below is the rule.
        expect(tables).toEqual(
            expect.arrayContaining(['roles', 'authz_epoch', 'role_rules'])
        )
        expect(AUTHZ_TABLES.every((entry) => entry.writer === 'identity')).toBe(
            true
        )
    })

    it('refuses a second writer — and a non-identity reader — of the policy tables', () => {
        expect(mayWrite('roles', 'identity')).toBe(true)
        expect(mayWrite('authz_epoch', 'identity')).toBe(true)
        expect(mayWrite('roles', 'project')).toBe(false)
        expect(mayWrite('authz_epoch', 'runtime')).toBe(false)
        expect(mayRead('roles', 'project')).toBe(false)
    })
})

describe('per-area enforcement flags', () => {
    it('reads only `authz.mode.<area>` values that are shadow or enforce', () => {
        expect(
            parseAuthzModeRows([
                { key: 'authz.mode.user', value: 'enforce' },
                { key: 'authz.mode.project', value: 'shadow' },
                { key: 'authz.mode.broken', value: 'off' },
                { key: 'unrelated', value: 'enforce' },
            ])
        ).toEqual({ user: 'enforce', project: 'shadow' })
    })

    it('overrides the fallback per area and inherits it elsewhere', () => {
        expect(
            modeForArea('user:delete', { user: 'enforce' }, 'shadow', null)
        ).toBe('enforce')
        expect(
            modeForArea('project:read', { user: 'enforce' }, 'shadow', null)
        ).toBe('shadow')
    })

    it('a kill switch returns shadow, never off, so the gate keeps logging', () => {
        expect(
            modeForArea('user:delete', { user: 'enforce' }, 'enforce', 'shadow')
        ).toBe('shadow')
        // An app that never opted in stays off: there is no running gate to clamp.
        expect(modeForArea('user:delete', {}, 'off', 'shadow')).toBe('off')
    })

    it('reads the kill switch from a settings row or the environment', () => {
        expect(
            killSwitchFrom([{ key: 'authz.killSwitch', value: 'shadow' }], {})
        ).toBe('shadow')
        expect(
            killSwitchFrom([{ key: 'authz.killSwitch', value: 'enforce' }], {})
        ).toBeNull()
        expect(
            killSwitchFrom([], {
                AUTHZ_KILL_SWITCH: 'shadow',
            })
        ).toBe('shadow')
    })
})

describe('the boot invariant (SEC-081)', () => {
    it('reports an empty catalogue and a missing owner, rather than passing', () => {
        expect(authzBootViolations({ roles: [], activeOwners: 0 })).toEqual([
            expect.objectContaining({ code: 'no-roles' }),
            expect.objectContaining({ code: 'no-superAdmin' }),
            expect.objectContaining({ code: 'no-active-owner' }),
        ])
    })

    it('reports a banned/removed last owner as not ready', () => {
        const readiness = installAuthzBootReadiness({
            roles: [{ name: 'superAdmin', permissions: ['user:delete'] }],
            activeOwners: 0,
        })
        expect(readiness.ready).toBe(false)
        expect(readiness.violations.map((entry) => entry.code)).toEqual([
            'no-active-owner',
        ])
    })

    it('passes with a usable owner role and one active owner', () => {
        expect(
            authzBootViolations({
                roles: [{ name: 'superAdmin', permissions: ['user:delete'] }],
                activeOwners: 1,
            })
        ).toEqual([])
    })
})

describe('deployer authz recover', () => {
    it('needs an explicit email and refuses an unknown flag', () => {
        expect(() => parseAuthzRecoverArgs(['recover'])).toThrow(
            '--grant-owner needs an email'
        )
        expect(() =>
            parseAuthzRecoverArgs([
                'recover',
                '--grant-owner',
                'x@y.z',
                '--force',
            ])
        ).toThrow('unknown argument: --force')
        expect(
            parseAuthzRecoverArgs([
                'authz',
                'recover',
                '--grant-owner',
                'owner@example.com',
                '--database-url',
                'postgres://db',
            ])
        ).toEqual({
            command: 'recover',
            email: 'owner@example.com',
            databaseUrl: 'postgres://db',
        })
    })

    it('never creates an account, and unbans a banned owner', () => {
        expect(planOwnerRecovery(null)).toEqual({ kind: 'missing' })
        expect(
            planOwnerRecovery({
                id: 'u1',
                email: 'owner@example.com',
                role: 'superAdmin',
                banned: false,
            })
        ).toEqual({ kind: 'already-owner', id: 'u1' })
        expect(
            planOwnerRecovery({
                id: 'u2',
                email: 'banned@example.com',
                role: 'superAdmin',
                banned: true,
            })
        ).toEqual({ kind: 'promote', id: 'u2', unban: true })
    })
})
