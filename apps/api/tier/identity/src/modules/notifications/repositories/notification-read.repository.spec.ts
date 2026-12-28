import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { NotificationReadRepository } from './notification-read.repository'

const repository = new NotificationReadRepository.live()

const provideDb = (db: unknown) => <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>
) => effect.pipe(Effect.provideService(DatabasePort, { db } as never))

describe('NotificationReadRepository empty-array early returns', () => {
    it('returns no incident rows for an explicit empty service scope', async () => {
        const result = await Effect.runPromise(
            repository
                .listIncidentRows({ since: null, serviceIds: [] })
                .pipe(provideDb({}))
        )
        expect(result).toEqual({ rows: [], truncated: false })
    })

    it('returns no deliveries without incident row ids', async () => {
        const result = await Effect.runPromise(
            repository.listIncidentDeliveries([]).pipe(provideDb({}))
        )
        expect(result).toEqual({ deliveries: [] })
    })

    it('returns no audit entries without target ids', async () => {
        const result = await Effect.runPromise(
            repository.listIncidentAuditEntries([]).pipe(provideDb({}))
        )
        expect(result).toEqual({ entries: [] })
    })

    it('returns no escalation policy names without ids', async () => {
        const result = await Effect.runPromise(
            repository.escalationPolicyNames([]).pipe(provideDb({}))
        )
        expect(result).toEqual({ policies: [] })
    })
})
