import { describe, expect, it } from 'vitest'

import type { ManagedServicesShape } from '../../../managed-services'

import {
    databaseEnvOf,
    resolveIdentityDatabaseUrl,
    resolveServiceDatabaseTargets,
} from './service-databases'

const managed = {
    configFor: () => ({
        enabled: false,
        host: 'global-db',
        port: 5432,
        user: 'deployer',
        name: 'deployer',
        image: 'postgres:16-alpine',
    }),
} as unknown as ManagedServicesShape

describe('split service database resolution', () => {
    it('reads all service and platform URLs from env credentials', () => {
        const env = databaseEnvOf({
            values: {
                SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                SERVICE_DB_RUNTIME_PASSWORD: 'runtime-pw',
                SERVICE_DB_FLEET_PASSWORD: 'fleet-pw',
                SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                PLATFORM_DB_PASSWORD: 'platform-pw',
            },
        })
        const targets = resolveServiceDatabaseTargets(env, managed)

        expect(targets.map((target) => target.service)).toEqual([
            'identity',
            'project',
            'runtime',
            'fleet',
            'health',
            'platform',
        ])
        expect(resolveIdentityDatabaseUrl(env, managed)).toBe(
            'postgresql://identity:identity-pw@global-db:5432/identity_db'
        )
        expect(targets.at(-1)?.url).toBe(
            'postgresql://platform:platform-pw@global-db:5432/platform_db'
        )
    })

    it('fails clearly when a service password is missing (no default)', () => {
        const saved = process.env.SERVICE_DB_IDENTITY_PASSWORD
        delete process.env.SERVICE_DB_IDENTITY_PASSWORD
        try {
            expect(() =>
                resolveIdentityDatabaseUrl(databaseEnvOf({ values: {} }), managed)
            ).toThrow(/SERVICE_DB_IDENTITY_PASSWORD is required/)
        } finally {
            if (saved !== undefined)
                process.env.SERVICE_DB_IDENTITY_PASSWORD = saved
        }
    })

    it('fails clearly when the platform password is missing (no default)', () => {
        const saved = process.env.PLATFORM_DB_PASSWORD
        delete process.env.PLATFORM_DB_PASSWORD
        try {
            const env = databaseEnvOf({
                values: {
                    SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_RUNTIME_PASSWORD: 'runtime-pw',
                    SERVICE_DB_FLEET_PASSWORD: 'fleet-pw',
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                },
            })
            expect(() => resolveServiceDatabaseTargets(env, managed)).toThrow(
                /PLATFORM_DB_PASSWORD is required/
            )
        } finally {
            if (saved !== undefined) process.env.PLATFORM_DB_PASSWORD = saved
        }
    })
})
