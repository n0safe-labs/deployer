import { describe, expect, it } from 'vitest'

import { apiEnvSchema, managedGlobalDbSchema, type ManagedGlobalDbEnv } from '../index'
import {
    DB_SERVICES,
    SPLIT_READY_SERVICES,
    isSplitReady,
    platformDbName,
    resolvePlatformDbUrl,
    resolveServiceDbUrl,
    resolveServiceReplicaUrls,
    serviceDbName,
} from '../service-database'

const global: ManagedGlobalDbEnv = {
    enabled: false,
    host: 'global-db',
    port: 5432,
    user: 'deployer',
    password: 'g-pass',
    name: 'deployer',
    image: 'postgres:16-alpine',
}

describe('DB_SERVICES', () => {
    it('is the fixed list of five services that own a database (the BFF is stateless)', () => {
        expect(DB_SERVICES).toEqual([
            'identity',
            'project',
            'runtime',
            'fleet',
            'health',
        ])
    })
})

describe('SPLIT_READY_SERVICES', () => {
    it('covers every database service now that every baseline exists', () => {
        expect(SPLIT_READY_SERVICES).toEqual(DB_SERVICES)
        for (const service of DB_SERVICES) {
            expect(isSplitReady(service)).toBe(true)
        }
    })
})

describe('apiEnvSchema: database-per-service keys', () => {
    it('accepts exactly the services DB_SERVICES lists, so the two cannot drift', () => {
        const dbService = apiEnvSchema.shape.DB_SERVICE

        for (const service of DB_SERVICES) {
            expect(dbService.safeParse(service).success).toBe(true)
        }
        expect(dbService.safeParse('billing').success).toBe(false)
        expect(dbService.safeParse('bff').success).toBe(false)
        expect(dbService.safeParse(undefined).success).toBe(true)
    })

    it('defaults the role catalogue to auto, derived from the service', () => {
        expect(apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.parse(undefined)).toBe(
            'auto'
        )
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('auto').success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('database').success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('identity').success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('file').success
        ).toBe(false)
    })

    it('keeps the generic credentials optional, treating Compose-empty values as unset', () => {
        expect(apiEnvSchema.shape.SERVICE_DB_URL.parse(undefined)).toBeUndefined()
        expect(apiEnvSchema.shape.SERVICE_DB_URL.parse('')).toBeUndefined()
        expect(apiEnvSchema.shape.SERVICE_DB_URL.safeParse('   ').success).toBe(
            false
        )
        expect(apiEnvSchema.shape.SERVICE_DB_PASSWORD.parse(undefined)).toBeUndefined()
        expect(apiEnvSchema.shape.SERVICE_DB_PASSWORD.parse('')).toBeUndefined()
    })

    it('requires remote auth and AUTH_SERVICE_URL for every non-identity service', () => {
        for (const service of DB_SERVICES) {
            if (service === 'identity') continue
            const local = apiEnvSchema.safeParse({ DB_SERVICE: service })
            expect(local.success, `${service} must refuse local auth`).toBe(false)
            if (!local.success) {
                expect(
                    local.error.issues.some((issue) =>
                        issue.message.includes('AUTH_PROVIDER=remote')
                    )
                ).toBe(true)
            }
            expect(
                apiEnvSchema.safeParse({
                    DB_SERVICE: service,
                    AUTH_PROVIDER: 'remote',
                    AUTH_SERVICE_URL: 'http://identity:3102',
                }).success
            ).toBe(true)
        }

        expect(apiEnvSchema.safeParse({ DB_SERVICE: 'identity' }).success).toBe(
            true
        )
        expect(
            apiEnvSchema.safeParse({
                DB_SERVICE: 'identity',
                AUTH_PROVIDER: 'remote',
                AUTH_SERVICE_URL: 'http://identity:3102',
            }).success
        ).toBe(false)
    })

    it('defaults boot migration off and only applies when explicitly opted in', () => {
        const env = apiEnvSchema.parse({})
        expect('SERVICE_DB_MIGRATE_ON_BOOT' in env).toBe(true)
        expect(env.SERVICE_DB_MIGRATE_ON_BOOT).toBe(false)
        expect(
            apiEnvSchema.parse({ SERVICE_DB_MIGRATE_ON_BOOT: 'true' })
                .SERVICE_DB_MIGRATE_ON_BOOT
        ).toBe(true)
        expect(
            apiEnvSchema.parse({ SERVICE_DB_MIGRATE_ON_BOOT: '1' })
                .SERVICE_DB_MIGRATE_ON_BOOT
        ).toBe(true)
    })

    it('keeps the platform database credentials optional (platform_db is always separate)', () => {
        expect(apiEnvSchema.shape.PLATFORM_DB_URL.parse(undefined)).toBeUndefined()
        expect(apiEnvSchema.shape.PLATFORM_DB_URL.parse('')).toBeUndefined()
        expect(
            apiEnvSchema.shape.PLATFORM_DB_URL.safeParse('   ').success
        ).toBe(false)
        expect(
            apiEnvSchema.shape.PLATFORM_DB_PASSWORD.parse(undefined)
        ).toBeUndefined()
        expect(apiEnvSchema.shape.PLATFORM_DB_PASSWORD.parse('')).toBeUndefined()
    })
})

describe('serviceDbName', () => {
    it('names each database after its service', () => {
        expect(serviceDbName('identity')).toBe('identity_db')
        expect(serviceDbName('project')).toBe('project_db')
        expect(serviceDbName('runtime')).toBe('runtime_db')
        expect(serviceDbName('fleet')).toBe('fleet_db')
        expect(serviceDbName('health')).toBe('health_db')
    })
})

describe('platformDbName', () => {
    it('names the platform database', () => {
        expect(platformDbName()).toBe('platform_db')
    })
})

describe('resolvePlatformDbUrl', () => {
    it('lets an explicit PLATFORM_DB_URL win without a password', () => {
        expect(
            resolvePlatformDbUrl(
                { PLATFORM_DB_URL: 'postgresql://platform:pw@db:5432/platform_db' },
                global
            )
        ).toBe('postgresql://platform:pw@db:5432/platform_db')
    })

    it('derives role platform and platform_db from PLATFORM_DB_PASSWORD, encoding the password', () => {
        expect(
            resolvePlatformDbUrl(
                {
                    PLATFORM_DB_PASSWORD: 'p@ss/word',
                },
                global
            )
        ).toBe('postgresql://platform:p%40ss%2Fword@global-db:5432/platform_db')
    })

    it('refuses to invent or fall back to a password', () => {
        expect(() => resolvePlatformDbUrl({}, global)).toThrow(
            /PLATFORM_DB_PASSWORD/
        )
        expect(() =>
            resolvePlatformDbUrl({ PLATFORM_DB_PASSWORD: '' }, global)
        ).toThrow(/PLATFORM_DB_PASSWORD/)
    })
})

describe('resolveServiceDbUrl', () => {
    it('derives the service URL from its own password (split is mandatory)', () => {
        expect(
            resolveServiceDbUrl(
                'health',
                { SERVICE_DB_HEALTH_PASSWORD: 'h-pass' },
                global
            )
        ).toBe('postgresql://health:h-pass@global-db:5432/health_db')
    })

    it('lets an explicit URL win, no password needed', () => {
        const env = { SERVICE_DB_HEALTH_URL: 'postgresql://x:y@h:1/z' }
        expect(resolveServiceDbUrl('health', env, global)).toBe(
            'postgresql://x:y@h:1/z'
        )
        expect(
            resolveServiceDbUrl(
                'fleet',
                { SERVICE_DB_FLEET_URL: 'postgresql://x:y@h:1/z' },
                global
            )
        ).toBe('postgresql://x:y@h:1/z')
    })

    it('uses the global host and port', () => {
        const env = { SERVICE_DB_PROJECT_PASSWORD: 's3cret' }
        const remote = { ...global, host: 'db.internal', port: 6543 }
        expect(resolveServiceDbUrl('project', env, remote)).toBe(
            'postgresql://project:s3cret@db.internal:6543/project_db'
        )
    })

    it('falls back to the global host/port defaults when unset', () => {
        // Parsed through the schema so the test uses the same defaults the app sees.
        const defaults = managedGlobalDbSchema.parse({ password: 'g-pass' })
        expect(
            resolveServiceDbUrl(
                'runtime',
                { SERVICE_DB_RUNTIME_PASSWORD: 's3cret' },
                defaults
            )
        ).toBe('postgresql://runtime:s3cret@global-db:5432/runtime_db')
    })

    it('URL-encodes the password', () => {
        const env = { SERVICE_DB_RUNTIME_PASSWORD: 'p@ss/w:rd' }
        expect(resolveServiceDbUrl('runtime', env, global)).toBe(
            'postgresql://runtime:p%40ss%2Fw%3Ard@global-db:5432/runtime_db'
        )
    })

    it('refuses to invent or fall back to a password', () => {
        expect(() => resolveServiceDbUrl('runtime', {}, global)).toThrow(
            /SERVICE_DB_RUNTIME_PASSWORD/
        )
        expect(() =>
            resolveServiceDbUrl(
                'runtime',
                { SERVICE_DB_RUNTIME_PASSWORD: '' },
                global
            )
        ).toThrow(/SERVICE_DB_RUNTIME_PASSWORD/)
        expect(() => resolveServiceDbUrl('identity', {}, global)).toThrow(
            /SERVICE_DB_IDENTITY_PASSWORD/
        )
    })
})

describe('resolveServiceReplicaUrls', () => {
    it('is empty when unset', () => {
        expect(resolveServiceReplicaUrls('project', {})).toEqual([])
    })

    it('is empty for an empty or whitespace-only value', () => {
        expect(
            resolveServiceReplicaUrls('project', {
                SERVICE_DB_PROJECT_REPLICA_URLS: '',
            })
        ).toEqual([])
        expect(
            resolveServiceReplicaUrls('project', {
                SERVICE_DB_PROJECT_REPLICA_URLS: '  ,  ',
            })
        ).toEqual([])
    })

    it('splits and trims a comma list, dropping empty entries', () => {
        expect(
            resolveServiceReplicaUrls('project', {
                SERVICE_DB_PROJECT_REPLICA_URLS: ' a , b ,, ',
            })
        ).toEqual(['a', 'b'])
    })

    it('reads only the requested service key', () => {
        expect(
            resolveServiceReplicaUrls('fleet', {
                SERVICE_DB_PROJECT_REPLICA_URLS: 'a',
                SERVICE_DB_FLEET_REPLICA_URLS: 'b',
            })
        ).toEqual(['b'])
    })
})
