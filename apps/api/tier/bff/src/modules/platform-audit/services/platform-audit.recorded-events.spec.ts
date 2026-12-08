import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../repositories/platform-audit.repository'

import {
    promotionPolicyAuditFacts,
    recordGroupPromotionPolicyChange,
    recordPromotionPolicyChange,
} from './platform-audit.recorded-events'
import {
    PlatformAuditService,
    type PlatformAuditEventInput,
} from './platform-audit.service'

describe('the promotion-policy audit facts', () => {
    it('is null when the change does not touch a promotion key', () => {
        expect(promotionPolicyAuditFacts({}, [])).toBeNull()
        expect(
            promotionPolicyAuditFacts({ 'runtime.cpu': '1' }, [
                'runtime.memory',
            ])
        ).toBeNull()
    })

    it('summarises enabling the flag', () => {
        expect(
            promotionPolicyAuditFacts({ 'promotion.enabled': true }, [])
        ).toEqual({
            changedKeys: ['promotion.enabled'],
            summary: 'Enabled promotion for a service',
        })
    })

    it('summarises disabling the flag', () => {
        expect(
            promotionPolicyAuditFacts({ 'promotion.enabled': false }, [])
        ).toEqual({
            changedKeys: ['promotion.enabled'],
            summary: 'Disabled promotion for a service',
        })
    })

    it('summarises any other promotion change without claiming a flag', () => {
        expect(
            promotionPolicyAuditFacts({ 'promotion.allowedRoles': ['ops'] }, [])
        ).toEqual({
            changedKeys: ['promotion.allowedRoles'],
            summary: 'Changed the promotion policy of a service',
        })
    })

    it('keeps only promotion keys, deduplicated and sorted, including unset', () => {
        expect(
            promotionPolicyAuditFacts(
                {
                    'promotion.targetKinds': ['web'],
                    'runtime.cpu': '2',
                    'promotion.allowedRoles': ['ops'],
                },
                ['promotion.enabled', 'promotion.targetKinds', 'runtime.memory']
            )
        ).toEqual({
            changedKeys: [
                'promotion.allowedRoles',
                'promotion.enabled',
                'promotion.targetKinds',
            ],
            summary: 'Changed the promotion policy of a service',
        })
    })

    it('treats an unset promotion key as a policy change on its own', () => {
        expect(
            promotionPolicyAuditFacts({}, ['promotion.allowedRoles'])
        ).toEqual({
            changedKeys: ['promotion.allowedRoles'],
            summary: 'Changed the promotion policy of a service',
        })
    })
})

describe('recording a promotion-policy change', () => {
    function harness() {
        const recorded: PlatformAuditEventInput[] = []
        const audit = {
            recordQuietly: (input: PlatformAuditEventInput) =>
                Effect.sync(() => {
                    recorded.push(input)
                }),
        }
        const run = (
            effect: Effect.Effect<
                void,
                never,
                PlatformAuditService | PlatformAuditRepository | DatabasePort
            >
        ) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(PlatformAuditService, audit as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, { db: null as never })
                )
            )
        return { recorded, run }
    }

    it('writes the service action with the summary and the changed keys', async () => {
        const { recorded, run } = harness()

        await run(
            recordPromotionPolicyChange({
                serviceId: 'svc-1',
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                set: { 'promotion.enabled': true },
                unset: [],
                path: '/services/svc-1/settings',
            })
        )

        expect(recorded).toEqual([
            {
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                action: 'service.promotion.policy.update',
                resourceType: 'service',
                serviceId: 'svc-1',
                summary: 'Enabled promotion for a service',
                metadata: {
                    method: 'PATCH',
                    path: '/services/svc-1/settings',
                    status: 200,
                    changedKeys: ['promotion.enabled'],
                },
            },
        ])
    })

    it('writes nothing for an unrelated service settings patch', async () => {
        const { recorded, run } = harness()

        await run(
            recordPromotionPolicyChange({
                serviceId: 'svc-1',
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                set: { 'runtime.cpu': '2' },
                unset: ['runtime.memory'],
                path: '/services/svc-1/settings',
            })
        )

        expect(recorded).toHaveLength(0)
    })

    it('writes the group action against the group resource', async () => {
        const { recorded, run } = harness()

        await run(
            recordGroupPromotionPolicyChange({
                groupId: 'grp-1',
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                set: { 'promotion.enabled': true },
                unset: ['promotion.allowedRoles'],
                path: '/groups/grp-1/settings',
            })
        )

        expect(recorded).toEqual([
            {
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                action: 'group.promotion.policy.update',
                resourceType: 'group',
                resourceId: 'grp-1',
                summary: 'Enabled promotion for a service',
                metadata: {
                    method: 'PATCH',
                    path: '/groups/grp-1/settings',
                    status: 200,
                    changedKeys: [
                        'promotion.allowedRoles',
                        'promotion.enabled',
                    ],
                },
            },
        ])
    })

    it('writes nothing for an unrelated group settings patch', async () => {
        const { recorded, run } = harness()

        await run(
            recordGroupPromotionPolicyChange({
                groupId: 'grp-1',
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                set: { 'runtime.cpu': '2' },
                unset: ['runtime.memory'],
                path: '/groups/grp-1/settings',
            })
        )

        expect(recorded).toHaveLength(0)
    })
})
