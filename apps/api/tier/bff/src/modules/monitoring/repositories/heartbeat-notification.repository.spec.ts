import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { HeartbeatNotificationLedgerRepository } from './heartbeat-notification.repository'

const dialect = new PgDialect()
const compiled = (condition: unknown) => dialect.sqlToQuery(condition as never)

const MONITOR_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'

describe('HeartbeatNotificationLedgerRepository', () => {
    it('scopes listDeliveriesForMonitor by currentOrganizationId()', async () => {
        const where = vi.fn((_condition: unknown) => ({
            orderBy: () => ({
                limit: () => Promise.resolve([]),
            }),
        }))
        const db = { select: () => ({ from: () => ({ where }) }) }
        const repository = new HeartbeatNotificationLedgerRepository.live()
        await runWithTenant('org-a', () =>
            Effect.runPromise(
                repository
                    .listDeliveriesForMonitor(MONITOR_ID, 25)
                    .pipe(Effect.provideService(DatabasePort, { db } as never))
            )
        )
        const query = compiled(where.mock.calls[0]?.[0])
        expect(query.sql).toContain(
            '"heartbeat_notification_deliveries"."organization_id" ='
        )
        expect(query.sql).toContain(
            '"heartbeat_notification_deliveries"."monitor_id" ='
        )
        expect(query.params).toContain('org-a')
        expect(query.params).toContain(MONITOR_ID)
    })

    it('lists enabled project/service routes covering the monitor and skips other scopes', async () => {
        const where = vi.fn((_condition: unknown) => ({
            orderBy: () => ({
                limit: () => Promise.resolve([]),
            }),
        }))
        const db = { select: () => ({ from: () => ({ where }) }) }
        const repository = new HeartbeatNotificationLedgerRepository.live()
        await Effect.runPromise(
            repository
                .listEnabledRoutesForMonitor({
                    projectId: PROJECT_ID,
                    serviceId: SERVICE_ID,
                })
                .pipe(Effect.provideService(DatabasePort, { db } as never))
        )
        const query = compiled(where.mock.calls[0]?.[0])
        expect(query.sql).toContain('"notification_routes"."enabled" =')
        expect(query.sql).toContain('"notification_routes"."scope" =')
        expect(query.sql).toContain('"notification_routes"."project_id" =')
        expect(query.sql).toContain('"notification_routes"."service_id" =')
        expect(query.params).toContain(PROJECT_ID)
        expect(query.params).toContain(SERVICE_ID)
    })

    it('lists only platform routes for a monitor with no project/service scope', async () => {
        const where = vi.fn((_condition: unknown) => ({
            orderBy: () => ({
                limit: () => Promise.resolve([]),
            }),
        }))
        const db = { select: () => ({ from: () => ({ where }) }) }
        const repository = new HeartbeatNotificationLedgerRepository.live()
        await Effect.runPromise(
            repository
                .listEnabledRoutesForMonitor({
                    projectId: null,
                    serviceId: null,
                })
                .pipe(Effect.provideService(DatabasePort, { db } as never))
        )
        const query = compiled(where.mock.calls[0]?.[0])
        expect(query.sql).toContain('"notification_routes"."scope" =')
        expect(query.params).toContain('platform')
        expect(query.params).not.toContain(PROJECT_ID)
    })
})
