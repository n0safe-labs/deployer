import { describe, expect, it } from 'vitest'

import { apiEnvSchema } from '../index'
import {
    DB_SERVICES,
    resolveServiceDbUrl,
    resolveServiceReplicaUrls,
    serviceDbMode,
    serviceDbName,
} from '../service-database'

describe('apiEnvSchema: database-per-service keys', () => {
    it('accepts exactly the services DB_SERVICES lists, so the two cannot drift', () => {
        const dbService = apiEnvSchema.shape.DB_SERVICE

        for (const service of DB_SERVICES) {
            expect(dbService.safeParse(service).success).toBe(true)
        }
        expect(dbService.safeParse('billing').success).toBe(false)
        expect(dbService.safeParse(undefined).success).toBe(true)
    })

    it('defaults to shared mode, so an unset process behaves as before', () => {
        expect(apiEnvSchema.shape.SERVICE_DB_MODE.parse(undefined)).toBe(
            'shared'
        )
    })

    it('defaults the role catalogue to the database', () => {
        expect(apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.parse(undefined)).toBe(
            'database'
        )
    })
})

const global = {
    host: 'global-db',
    port: 5432,
    user: 'deployer',
    password: 'g-pass',
    name: 'deployer',
} as never

describe('serviceDbMode', () => {
    it('defaults to shared, so an unset or unknown value changes nothing', () => {
        expect(serviceDbMode({})).toBe('shared')
        expect(serviceDbMode({ SERVICE_DB_MODE: 'weird' })).toBe('shared')
    })
    it('is split only when asked', () => {
        expect(serviceDbMode({ SERVICE_DB_MODE: 'split' })).toBe('split')
    })
})

describe('resolveServiceDbUrl', () => {
    it('falls back to the global URL in shared mode', () => {
        expect(resolveServiceDbUrl('health', {}, global)).toBe(
            'postgresql://deployer:g-pass@global-db:5432/deployer'
        )
    })

    it('derives the service role, password and database in split mode', () => {
        const env = {
            SERVICE_DB_MODE: 'split',
            SERVICE_DB_HEALTH_PASSWORD: 'p@ss/word',
        }
        expect(resolveServiceDbUrl('health', env, global)).toBe(
            'postgresql://health:p%40ss%2Fword@global-db:5432/health_db'
        )
    })

    it('lets an explicit URL win over everything', () => {
        const env = {
            SERVICE_DB_MODE: 'split',
            SERVICE_DB_FLEET_URL: 'postgresql://x:y@h:1/z',
        }
        expect(resolveServiceDbUrl('fleet', env, global)).toBe(
            'postgresql://x:y@h:1/z'
        )
    })

    it('refuses to invent a password in split mode', () => {
        expect(() =>
            resolveServiceDbUrl('runtime', { SERVICE_DB_MODE: 'split' }, global)
        ).toThrow(/SERVICE_DB_RUNTIME_PASSWORD/)
    })

    it('names each database after its service', () => {
        expect(serviceDbName('identity')).toBe('identity_db')
    })
})

describe('resolveServiceReplicaUrls', () => {
    it('is empty when unset', () => {
        expect(resolveServiceReplicaUrls('project', {})).toEqual([])
    })
    it('splits and trims a comma list', () => {
        expect(
            resolveServiceReplicaUrls('project', {
                SERVICE_DB_PROJECT_REPLICA_URLS: ' a , b ,, ',
            })
        ).toEqual(['a', 'b'])
    })
})
