import { describe, expect, it } from 'vitest'

import {
    managedGlobalDbSchema,
    type ManagedGlobalDbEnv,
} from '@deployer/env'

import {
    resolveProcessDatabaseUrl,
    type ProcessDatabaseUrlInput,
} from './process-database-url'

const managed = (enabled: boolean): ManagedGlobalDbEnv =>
    managedGlobalDbSchema.parse({
        enabled,
        host: 'global-db',
        port: 5432,
        user: 'deployer',
        password: 'g-pass',
        name: 'deployer',
    })

const base: ProcessDatabaseUrlInput = {
    service: undefined,
    url: undefined,
    password: undefined,
    managed: managed(false),
    snapshotUrl: 'postgresql://snap:pw@node:5432/deployer',
}

describe('resolveProcessDatabaseUrl', () => {
    describe('service process (DB_SERVICE defined): mandatory own database', () => {
        it('gives the service its own role and database on the global server host', () => {
            expect(
                resolveProcessDatabaseUrl({
                    ...base,
                    service: 'health',
                    password: 'h-pass',
                })
            ).toEqual({
                origin: 'service',
                url: 'postgresql://health:h-pass@global-db:5432/health_db',
            })
        })

        it('never falls back to the global database, even when managed is enabled', () => {
            const result = resolveProcessDatabaseUrl({
                ...base,
                service: 'fleet',
                password: 'f-pass',
                managed: managed(true),
            })

            expect(result.origin).toBe('service')
            expect(result.url).toContain('/fleet_db')
        })

        it('lets an explicit SERVICE_DB_URL win', () => {
            expect(
                resolveProcessDatabaseUrl({
                    ...base,
                    service: 'runtime',
                    url: 'postgresql://r:p@replica:6432/runtime_db',
                }).url
            ).toBe('postgresql://r:p@replica:6432/runtime_db')
        })

        it('refuses to boot without credentials for its own role', () => {
            expect(() =>
                resolveProcessDatabaseUrl({
                    ...base,
                    service: 'project',
                })
            ).toThrow(/SERVICE_DB_PROJECT_PASSWORD/)
        })

        it('encodes a password that needs it, so it cannot break the URL', () => {
            expect(
                resolveProcessDatabaseUrl({
                    ...base,
                    service: 'identity',
                    password: 'p@ss/w:rd',
                }).url
            ).toBe(
                'postgresql://identity:p%40ss%2Fw%3Ard@global-db:5432/identity_db'
            )
        })
    })

    describe('platform-global process (DB_SERVICE undefined): ops control scope only', () => {
        it('uses the URL onboarding persisted in node_config', () => {
            expect(resolveProcessDatabaseUrl(base)).toEqual({
                origin: 'snapshot',
                url: 'postgresql://snap:pw@node:5432/deployer',
            })
        })

        it('uses the compose-managed global DB when it is enabled', () => {
            expect(
                resolveProcessDatabaseUrl({ ...base, managed: managed(true) })
            ).toEqual({
                origin: 'managed',
                url: 'postgresql://deployer:g-pass@global-db:5432/deployer',
            })
        })

        it('ignores service credentials without a DB_SERVICE', () => {
            const result = resolveProcessDatabaseUrl({
                ...base,
                url: 'postgresql://x:y@h:1/z',
                password: 'pw',
            })

            expect(result.origin).toBe('snapshot')
            expect(result.url).toBe('postgresql://snap:pw@node:5432/deployer')
        })

        it('keeps an empty snapshot URL empty: the pool waits for onboarding', () => {
            expect(
                resolveProcessDatabaseUrl({ ...base, snapshotUrl: '' })
            ).toEqual({ origin: 'snapshot', url: '' })
        })
    })
})
