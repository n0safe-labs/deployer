import { describe, expect, it } from 'vitest'

import {
    databaseContract,
    databaseBackupDestinationStatusSchema,
    databaseBackupExecutionDetailSchema,
    databaseBackupScheduleDetailSchema,
    databaseBackupScheduleUpdateInputSchema,
} from '@deployer/runtime-contracts'
import {
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

const routes = collectContractRoutes(databaseContract)
const backupRoutes = routes
    .filter((route) => route.path.includes('/backups'))
    .map(routeKey)
    .sort()

describe('database backup controls contract mapping', () => {
    it('serves the F09 update, pause, resume, events and destination routes', () => {
        expect(backupRoutes).toEqual(
            [
                'GET /databases/backups/executions',
                'GET /databases/backups/schedules',
                'POST /databases/backups/schedules',
                'PATCH /databases/backups/schedules/{}',
                'POST /databases/backups/schedules/{}/pause',
                'POST /databases/backups/schedules/{}/resume',
                'DELETE /databases/backups/schedules/{}',
                'GET /databases/{}/backups/schedule-events',
                'GET /databases/{}/backups/destination',
                'POST /databases/{}/backups',
                'POST /databases/{}/backups/drill',
            ].sort()
        )
    })

    it('keeps the new detail and update schemas strict and closed', () => {
        expect(
            databaseBackupScheduleUpdateInputSchema.safeParse({}).success
        ).toBe(true)
        expect(
            databaseBackupScheduleUpdateInputSchema.safeParse({
                destination: 'secondary',
            }).success
        ).toBe(false)
        expect(
            databaseBackupScheduleDetailSchema.safeParse({
                id: '11111111-1111-4111-8111-111111111111',
                databaseId: '22222222-2222-4222-8222-222222222222',
                cron: '0 3 * * *',
                enabled: true,
                retentionCount: 7,
                retentionDays: 0,
                maxStorageBytes: 0,
                destination: 's3',
                lastRunAt: null,
                nextRunAt: null,
                pausedAt: null,
                pausedBy: null,
                createdBy: 'user-1',
                createdAt: new Date(),
                updatedAt: new Date(),
            }).success
        ).toBe(true)
        expect(
            databaseBackupDestinationStatusSchema.safeParse({
                databaseId: '11111111-1111-4111-8111-111111111111',
                configured: false,
                misconfigured: false,
                primary: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    endpoint: null,
                    bucket: null,
                    prefix: null,
                    reason: null,
                },
                secondary: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    endpoint: null,
                    bucket: null,
                    prefix: null,
                    reason: null,
                },
                reason: 'The S3-compatible backup destination is not configured',
            }).success
        ).toBe(true)
        expect(
            databaseBackupExecutionDetailSchema.safeParse({
                id: '11111111-1111-4111-8111-111111111111',
                databaseId: '22222222-2222-4222-8222-222222222222',
                scheduleId: null,
                status: 'succeeded',
                startedAt: new Date(),
                finishedAt: new Date(),
                sizeBytes: 1,
                storageKey: 'k',
                checksum: 'a'.repeat(64),
                encryption: 'aes-256-gcm',
                error: null,
                prunedCount: 0,
                lastDrill: null,
                destination: 'local',
            }).success
        ).toBe(true)
    })
})
