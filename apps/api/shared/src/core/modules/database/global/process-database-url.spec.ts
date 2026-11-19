import { describe, expect, it } from 'vitest'

import {
    resolveProcessDatabaseUrl,
    type ProcessDatabaseUrlInput,
} from './process-database-url'

const managed = (enabled: boolean) =>
    ({
        enabled,
        host: 'global-db',
        port: 5432,
        user: 'deployer',
        password: 'g-pass',
        name: 'deployer',
    }) as never

const base: ProcessDatabaseUrlInput = {
    mode: 'shared',
    service: undefined,
    url: undefined,
    password: undefined,
    managed: managed(false),
    snapshotUrl: 'postgresql://snap:pw@node:5432/deployer',
}

describe('resolveProcessDatabaseUrl', () => {
    describe('shared mode (the default): exactly what the pool did before', () => {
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

        it('ignores DB_SERVICE and the service credentials: they only matter in split mode', () => {
            const result = resolveProcessDatabaseUrl({
                ...base,
                service: 'health',
                url: 'postgresql://x:y@h:1/z',
                password: 'pw',
            })

            expect(result.origin).toBe('snapshot')
        })

        it('keeps an empty snapshot URL empty: the pool waits for onboarding', () => {
            expect(
                resolveProcessDatabaseUrl({ ...base, snapshotUrl: '' })
            ).toEqual({ origin: 'snapshot', url: '' })
        })
    })

    describe('split mode', () => {
        it("gives the service its own role and database on the global server's host", () => {
            expect(
                resolveProcessDatabaseUrl({
                    ...base,
                    mode: 'split',
                    service: 'health',
                    password: 'h-pass',
                })
            ).toEqual({
                origin: 'service',
                url: 'postgresql://health:h-pass@global-db:5432/health_db',
            })
        })

        it('never falls back to the shared database, even when the managed one is enabled', () => {
            const result = resolveProcessDatabaseUrl({
                ...base,
                mode: 'split',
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
                    mode: 'split',
                    service: 'runtime',
                    url: 'postgresql://r:p@replica:6432/runtime_db',
                }).url
            ).toBe('postgresql://r:p@replica:6432/runtime_db')
        })

        it('refuses to boot without DB_SERVICE', () => {
            expect(() =>
                resolveProcessDatabaseUrl({ ...base, mode: 'split' })
            ).toThrow(/DB_SERVICE/)
        })

        it('refuses to boot without credentials for its own role', () => {
            expect(() =>
                resolveProcessDatabaseUrl({
                    ...base,
                    mode: 'split',
                    service: 'project',
                })
            ).toThrow(/SERVICE_DB_PROJECT_PASSWORD/)
        })

        it("encodes a password that needs it, so it cannot break the URL", () => {
            expect(
                resolveProcessDatabaseUrl({
                    ...base,
                    mode: 'split',
                    service: 'identity',
                    password: 'p@ss/w:rd',
                }).url
            ).toBe(
                'postgresql://identity:p%40ss%2Fw%3Ard@global-db:5432/identity_db'
            )
        })
    })
})
