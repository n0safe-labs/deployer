import { describe, expect, it } from 'vitest'

import {
    apiEnvSchema,
    managedGlobalDbSchema,
    type ManagedGlobalDbEnv,
} from '../index'
import {
    DB_SERVICES,
    resolveServiceDbUrl,
    resolveServiceReplicaUrls,
    serviceDbMode,
    serviceDbModeFor,
    serviceDbName,
    splitServiceNames,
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
    it('is the fixed list of services that own a database', () => {
        expect(DB_SERVICES).toEqual([
            'identity',
            'project',
            'runtime',
            'fleet',
            'health',
        ])
    })
})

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
        expect(
            apiEnvSchema.shape.SERVICE_DB_MODE.safeParse('split').success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.SERVICE_DB_MODE.safeParse('shared').success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.SERVICE_DB_MODE.safeParse('weird').success
        ).toBe(false)
    })

    it('defaults the role catalogue to auto, derived from service mode', () => {
        expect(apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.parse(undefined)).toBe(
            'auto'
        )
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('auto').success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('database')
                .success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('identity')
                .success
        ).toBe(true)
        expect(
            apiEnvSchema.shape.ROLE_CATALOGUE_SOURCE.safeParse('file').success
        ).toBe(false)
    })

    it('keeps the generic credentials optional but non-empty when set', () => {
        expect(
            apiEnvSchema.shape.SERVICE_DB_URL.parse(undefined)
        ).toBeUndefined()
        expect(apiEnvSchema.shape.SERVICE_DB_URL.safeParse('').success).toBe(
            false
        )
        expect(
            apiEnvSchema.shape.SERVICE_DB_PASSWORD.parse(undefined)
        ).toBeUndefined()
        expect(
            apiEnvSchema.shape.SERVICE_DB_PASSWORD.safeParse('').success
        ).toBe(false)
    })

    it('defaults boot migration off and only applies when explicitly opted in', () => {
        const env = apiEnvSchema.parse({})
        expect(Object.hasOwn(env, 'SERVICE_DB_MIGRATE_ON_BOOT')).toBe(true)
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

describe('serviceDbMode', () => {
    it('defaults to shared, so an unset or unknown value changes nothing', () => {
        expect(serviceDbMode({})).toBe('shared')
        expect(serviceDbMode({ SERVICE_DB_MODE: 'weird' })).toBe('shared')
        expect(serviceDbMode({ SERVICE_DB_MODE: 'SPLIT' })).toBe('shared')
    })

    it('is split only when asked', () => {
        expect(serviceDbMode({ SERVICE_DB_MODE: 'split' })).toBe('split')
        expect(serviceDbMode({ SERVICE_DB_MODE: 'shared' })).toBe('shared')
    })
})

describe('serviceDbModeFor', () => {
    it('lets a per-service split win while the generic mode is unset', () => {
        expect(
            serviceDbModeFor('health', { SERVICE_DB_HEALTH_MODE: 'split' })
        ).toBe('split')
    })

    it('lets a per-service split win over generic shared', () => {
        expect(
            serviceDbModeFor('health', {
                SERVICE_DB_MODE: 'shared',
                SERVICE_DB_HEALTH_MODE: 'split',
            })
        ).toBe('split')
    })

    it('lets a per-service shared win over generic split', () => {
        expect(
            serviceDbModeFor('project', {
                SERVICE_DB_MODE: 'split',
                SERVICE_DB_PROJECT_MODE: 'shared',
            })
        ).toBe('shared')
    })

    it('falls back to generic split when the per-service key is absent', () => {
        expect(serviceDbModeFor('project', { SERVICE_DB_MODE: 'split' })).toBe(
            'split'
        )
    })

    it('treats an unknown or empty per-service value as shared', () => {
        expect(
            serviceDbModeFor('health', {
                SERVICE_DB_MODE: 'split',
                SERVICE_DB_HEALTH_MODE: 'SPLIT',
            })
        ).toBe('shared')
        expect(
            serviceDbModeFor('health', {
                SERVICE_DB_MODE: 'split',
                SERVICE_DB_HEALTH_MODE: '',
            })
        ).toBe('shared')
        expect(
            serviceDbModeFor('health', {
                SERVICE_DB_MODE: 'split',
                SERVICE_DB_HEALTH_MODE: 'weird',
            })
        ).toBe('shared')
    })
})

describe('splitServiceNames', () => {
    it('returns only the services explicitly split', () => {
        expect(splitServiceNames({ SERVICE_DB_HEALTH_MODE: 'split' })).toEqual([
            'health',
        ])
    })

    it('is empty when nothing is split', () => {
        expect(splitServiceNames({})).toEqual([])
        expect(splitServiceNames({ SERVICE_DB_MODE: 'shared' })).toEqual([])
    })

    it('returns all five when generic split has no per-service overrides', () => {
        expect(splitServiceNames({ SERVICE_DB_MODE: 'split' })).toEqual([
            ...DB_SERVICES,
        ])
    })

    it('preserves DB_SERVICES order for a subset', () => {
        expect(
            splitServiceNames({
                SERVICE_DB_IDENTITY_MODE: 'split',
                SERVICE_DB_HEALTH_MODE: 'split',
            })
        ).toEqual(['identity', 'health'])
    })
})

describe('resolveServiceDbUrl', () => {
    it('falls back to the global URL in shared mode', () => {
        expect(resolveServiceDbUrl('health', {}, global)).toBe(
            'postgresql://deployer:g-pass@global-db:5432/deployer'
        )
    })

    it('derives the split URL from a per-service mode with generic mode unset', () => {
        expect(
            resolveServiceDbUrl(
                'health',
                {
                    SERVICE_DB_HEALTH_MODE: 'split',
                    SERVICE_DB_HEALTH_PASSWORD: 'h-pass',
                },
                global
            )
        ).toBe('postgresql://health:h-pass@global-db:5432/health_db')
    })

    it('derives the split URL from a per-service mode over generic shared', () => {
        expect(
            resolveServiceDbUrl(
                'health',
                {
                    SERVICE_DB_MODE: 'shared',
                    SERVICE_DB_HEALTH_MODE: 'split',
                    SERVICE_DB_HEALTH_PASSWORD: 'h-pass',
                },
                global
            )
        ).toBe('postgresql://health:h-pass@global-db:5432/health_db')
    })

    it('keeps the shared URL when a per-service mode is shared over generic split', () => {
        expect(
            resolveServiceDbUrl(
                'health',
                {
                    SERVICE_DB_MODE: 'split',
                    SERVICE_DB_HEALTH_MODE: 'shared',
                },
                global
            )
        ).toBe('postgresql://deployer:g-pass@global-db:5432/deployer')
    })

    it('lets an explicit URL win in shared mode', () => {
        const env = { SERVICE_DB_HEALTH_URL: 'postgresql://x:y@h:1/z' }
        expect(resolveServiceDbUrl('health', env, global)).toBe(
            'postgresql://x:y@h:1/z'
        )
    })

    it('lets an explicit URL win in split mode, no password needed', () => {
        const env = {
            SERVICE_DB_MODE: 'split',
            SERVICE_DB_FLEET_URL: 'postgresql://x:y@h:1/z',
        }
        expect(resolveServiceDbUrl('fleet', env, global)).toBe(
            'postgresql://x:y@h:1/z'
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

    it('uses the global host and port in split mode', () => {
        const env = {
            SERVICE_DB_MODE: 'split',
            SERVICE_DB_PROJECT_PASSWORD: 's3cret',
        }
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
                {
                    SERVICE_DB_MODE: 'split',
                    SERVICE_DB_RUNTIME_PASSWORD: 's3cret',
                },
                defaults
            )
        ).toBe('postgresql://runtime:s3cret@global-db:5432/runtime_db')
    })

    it('URL-encodes the password in split mode', () => {
        const env = {
            SERVICE_DB_MODE: 'split',
            SERVICE_DB_RUNTIME_PASSWORD: 'p@ss/w:rd',
        }
        expect(resolveServiceDbUrl('runtime', env, global)).toBe(
            'postgresql://runtime:p%40ss%2Fw%3Ard@global-db:5432/runtime_db'
        )
    })

    it('refuses to invent a password in split mode', () => {
        expect(() =>
            resolveServiceDbUrl('runtime', { SERVICE_DB_MODE: 'split' }, global)
        ).toThrow(/SERVICE_DB_RUNTIME_PASSWORD/)
        expect(() =>
            resolveServiceDbUrl(
                'runtime',
                { SERVICE_DB_MODE: 'split', SERVICE_DB_RUNTIME_PASSWORD: '' },
                global
            )
        ).toThrow(/SERVICE_DB_RUNTIME_PASSWORD/)
    })

    it('never silently falls back to shared in split mode', () => {
        expect(() =>
            resolveServiceDbUrl(
                'identity',
                { SERVICE_DB_MODE: 'split' },
                global
            )
        ).toThrow(/SERVICE_DB_IDENTITY_PASSWORD/)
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
