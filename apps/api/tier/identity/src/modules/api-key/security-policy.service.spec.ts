import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'

import { authMfaPolicy } from '@deployer/nest-schema/global/identity/mfa-policy'

import { DatabasePort } from '@identity/core/database/database.port'

import { SecurityPolicyForbidden } from './security-policy.errors'
import { SecurityPolicyService } from './security-policy.service'

type PolicyRow = typeof authMfaPolicy.$inferSelect

const updated: PolicyRow = {
    id: 'platform',
    enabled: true,
    factor: 'either',
    roles: [],
    projects: [],
    updatedBy: 'actor-1',
    updatedAt: new Date('2026-12-09T12:00:00.000Z'),
}

/** A database whose single write answers the stored row. */
const database = {
    insert: () => ({
        values: () => ({
            onConflictDoUpdate: () => ({
                returning: () => Promise.resolve([updated]),
            }),
        }),
    }),
}

/** The write, run as the given platform role. */
const updateAs = (role: string) =>
    new SecurityPolicyService.live()
        .updateMfaPolicy(
            { enabled: true, factor: 'either', roles: [], projects: [] },
            'actor-1'
        )
        .pipe(
            Effect.provideService(DatabasePort, {
                db: database,
            } as never),
            Effect.provideService(CurrentActor, Actor.user('actor-1', role)),
            Effect.provideService(Correlation, { id: 'test' }),
            Effect.provideService(HttpRequest, systemRequest)
        )

describe('SecurityPolicyService.updateMfaPolicy', () => {
    it('refuses a viewer and a user', async () => {
        for (const role of ['viewer', 'user']) {
            const outcome = await Effect.runPromise(
                Effect.flip(updateAs(role))
            )

            expect(outcome).toBeInstanceOf(SecurityPolicyForbidden)
            expect(outcome).toMatchObject({ kind: 'forbidden' })
            expect(outcome.publicMessage()).toBe(
                'only a platform administrator may change the MFA policy'
            )
        }
    })

    it('lets an admin save the policy', async () => {
        const policy = await Effect.runPromise(updateAs('admin'))

        expect(policy).toMatchObject({ enabled: true, updatedBy: 'actor-1' })
    })
})
