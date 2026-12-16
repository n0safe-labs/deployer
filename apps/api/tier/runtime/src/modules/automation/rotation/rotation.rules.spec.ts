import { describe, expect, it } from 'vitest'

import {
    attemptNumber,
    backoffDelayMs,
    evaluateRotationHealth,
    healthTransition,
    isPolicyDue,
    leaseExpiresAt,
    leaseIsExpired,
    managedDatabasePasswordCommand,
    nextAttemptAt,
    nextRotationAt,
    parseRotationTarget,
    SECRET_ROTATION_MAX_BACKOFF_MS,
    unsupportedKindReason,
} from './rotation.rules'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const PROJECT = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'
const VARIABLE = '33333333-3333-4333-8333-333333333333'

describe('rotation target validation', () => {
    it('accepts the ids an environment-variable target needs', () => {
        const parsed = parseRotationTarget('environment_variable', {
            projectId: PROJECT,
            environmentId: ENVIRONMENT,
            variableId: VARIABLE,
        })
        expect(parsed).toEqual({
            ok: true,
            target: {
                kind: 'environment_variable',
                projectId: PROJECT,
                environmentId: ENVIRONMENT,
                variableId: VARIABLE,
            },
        })
    })

    it('refuses a missing id instead of calling a peer with an empty path', () => {
        const parsed = parseRotationTarget('environment_variable', {
            projectId: PROJECT,
            environmentId: ENVIRONMENT,
        })
        expect(parsed.ok).toBe(false)
        if (!parsed.ok) expect(parsed.reason).toContain('variableId')
    })

    it('refuses an id that is not a UUID where the peer path requires one', () => {
        const parsed = parseRotationTarget('managed_database_user', {
            databaseId: '../../etc/passwd',
        })
        expect(parsed.ok).toBe(false)
    })

    it('accepts an opaque Better Auth key id and rejects path characters', () => {
        expect(
            parseRotationTarget('api_key', { apiKeyId: 'key_01JABCDEF' }).ok
        ).toBe(true)
        expect(parseRotationTarget('api_key', { apiKeyId: 'a/b' }).ok).toBe(
            false
        )
    })

    it('does not blanket-mark provider credentials unsupported: the adapter decides', () => {
        expect(unsupportedKindReason('provider_credential')).toBeNull()
        expect(unsupportedKindReason('api_key')).toBeNull()
        expect(unsupportedKindReason('managed_database_user')).toBeNull()
    })
})

describe('due and backoff rules', () => {
    it('runs only an active, enabled policy whose next time has passed', () => {
        const base = {
            status: 'active' as const,
            enabled: true,
            nextRotationAt: new Date(NOW.getTime() - 1),
        }
        expect(isPolicyDue(base, NOW)).toBe(true)
        expect(isPolicyDue({ ...base, enabled: false }, NOW)).toBe(false)
        expect(isPolicyDue({ ...base, status: 'paused' }, NOW)).toBe(false)
        expect(
            isPolicyDue(
                { ...base, nextRotationAt: new Date(NOW.getTime() + 60_000) },
                NOW
            )
        ).toBe(false)
    })

    it('backs off exponentially and stops at six hours', () => {
        expect(backoffDelayMs(1)).toBe(60_000)
        expect(backoffDelayMs(2)).toBe(120_000)
        expect(backoffDelayMs(3)).toBe(240_000)
        expect(backoffDelayMs(100)).toBe(SECRET_ROTATION_MAX_BACKOFF_MS)
        expect(nextAttemptAt(NOW, 1).toISOString()).toBe(
            '2026-12-09T12:01:00.000Z'
        )
    })

    it('numbers attempts from the previous failure', () => {
        expect(attemptNumber(0)).toBe(1)
        expect(attemptNumber(4)).toBe(5)
    })

    it('re-arms on the interval and never below the minimum', () => {
        expect(nextRotationAt(NOW, 3600).toISOString()).toBe(
            '2026-12-09T13:00:00.000Z'
        )
        // 10s is below the coherent minimum; the policy gets a full minute.
        expect(nextRotationAt(NOW, 10).toISOString()).toBe(
            '2026-12-09T12:01:00.000Z'
        )
    })

    it('issues a lease for the TTL, or the interval when the TTL is zero', () => {
        expect(leaseExpiresAt(NOW, 3600, 0).toISOString()).toBe(
            '2026-12-09T13:00:00.000Z'
        )
        expect(leaseExpiresAt(NOW, 3600, 90).toISOString()).toBe(
            '2026-12-09T12:01:30.000Z'
        )
    })

    it('calls an active lease expired only after its instant', () => {
        const lease = { status: 'active', expiresAt: NOW }
        expect(leaseIsExpired(lease, NOW)).toBe(true)
        expect(leaseIsExpired(lease, new Date(NOW.getTime() - 1))).toBe(false)
        expect(leaseIsExpired({ ...lease, status: 'revoked' }, NOW)).toBe(false)
    })
})

describe('scheduler health', () => {
    it('reports never_ran before the first tick', () => {
        const health = evaluateRotationHealth(
            {
                leaseOwner: null,
                leaseExpiresAt: null,
                lastTickAt: null,
                lastSuccessAt: null,
                lastError: null,
            },
            NOW
        )
        expect(health.status).toBe('never_ran')
    })

    it('reports stale when the lease expired, even if a tick is recent', () => {
        const health = evaluateRotationHealth(
            {
                leaseOwner: 'node-a',
                leaseExpiresAt: new Date(NOW.getTime() - 1),
                lastTickAt: NOW,
                lastSuccessAt: NOW,
                lastError: null,
            },
            NOW
        )
        expect(health.status).toBe('stale')
        expect(health.reason).toContain('lease expired')
    })

    it('uses last_success_at, not last_tick_at, as the freshness proof', () => {
        const health = evaluateRotationHealth(
            {
                leaseOwner: 'node-a',
                leaseExpiresAt: new Date(NOW.getTime() + 60_000),
                lastTickAt: NOW,
                lastSuccessAt: new Date(NOW.getTime() - 10 * 60_000),
                lastError: null,
            },
            NOW,
            120
        )
        expect(health.status).toBe('stale')
        expect(health.reason).toContain('last successful rotation tick')
    })

    it('is healthy inside the grace window', () => {
        const health = evaluateRotationHealth(
            {
                leaseOwner: 'node-a',
                leaseExpiresAt: new Date(NOW.getTime() + 60_000),
                lastTickAt: NOW,
                lastSuccessAt: new Date(NOW.getTime() - 30_000),
                lastError: null,
            },
            NOW,
            120
        )
        expect(health).toEqual({ status: 'healthy', reason: null })
    })

    it('alerts once per transition, not once per tick', () => {
        expect(healthTransition(null, 'healthy')).toBeNull()
        expect(healthTransition(null, 'stale')).toBe('stale')
        expect(healthTransition('stale', 'stale')).toBeNull()
        expect(healthTransition('stale', 'healthy')).toBe('recovered')
        expect(healthTransition('healthy', 'healthy')).toBeNull()
    })
})

describe('managed database password commands', () => {
    const password = 'a'.repeat(48)

    it('builds a postgres ALTER ROLE that reads the container env', () => {
        const built = managedDatabasePasswordCommand({
            engine: 'postgres',
            username: 'deployer_user',
            databaseName: 'app',
            password,
        })
        expect(built.supported).toBe(true)
        if (built.supported) {
            expect(built.command.join(' ')).toContain('ALTER ROLE')
            expect(built.command.join(' ')).toContain('$POSTGRES_USER')
        }
    })

    it('builds mysql and mariadb commands with the right root variable', () => {
        const mysql = managedDatabasePasswordCommand({
            engine: 'mysql',
            username: 'deployer_user',
            databaseName: 'app',
            password,
        })
        const mariadb = managedDatabasePasswordCommand({
            engine: 'mariadb',
            username: 'deployer_user',
            databaseName: 'app',
            password,
        })
        expect(mysql.supported && mysql.command.join(' ')).toContain(
            '$MYSQL_ROOT_PASSWORD'
        )
        expect(mariadb.supported && mariadb.command.join(' ')).toContain(
            '$MARIADB_ROOT_PASSWORD'
        )
    })

    it('builds a mongosh changeUserPassword with a legacy fallback', () => {
        const built = managedDatabasePasswordCommand({
            engine: 'mongodb',
            username: 'deployer_user',
            databaseName: 'app',
            password,
        })
        expect(built.supported).toBe(true)
        if (built.supported) {
            const script = built.command.join(' ')
            expect(script).toContain('changeUserPassword')
            expect(script).toContain('|| mongo ')
        }
    })

    it('builds a redis CONFIG SET requirepass command with old and new auth', () => {
        const previousPassword = 'b'.repeat(48)
        const redis = managedDatabasePasswordCommand({
            engine: 'redis',
            username: 'default',
            databaseName: '0',
            password,
            previousPassword,
        })
        expect(redis.supported).toBe(true)
        if (redis.supported) {
            const script = redis.command.join(' ')
            expect(script).toContain('redis-cli')
            expect(script).toContain('CONFIG SET requirepass')
            expect(script).toContain(previousPassword)
            expect(script).toContain(password)
        }
        const withoutOld = managedDatabasePasswordCommand({
            engine: 'redis',
            username: 'default',
            databaseName: '0',
            password,
        })
        expect(withoutOld.supported).toBe(false)
        if (!withoutOld.supported) expect(withoutOld.reason).toContain('redis')
    })

    it('reports an unsupported engine and an unsafe password as unsupported, never faked', () => {
        const unsupported = managedDatabasePasswordCommand({
            engine: 'cassandra',
            username: 'deployer_user',
            databaseName: 'app',
            password,
        })
        expect(unsupported.supported).toBe(false)
        if (!unsupported.supported)
            expect(unsupported.reason).toContain('cassandra')

        const unsafe = managedDatabasePasswordCommand({
            engine: 'postgres',
            username: 'deployer_user',
            databaseName: 'app',
            password: "x'; DROP ROLE deployer_user; --",
        })
        expect(unsafe.supported).toBe(false)
    })
})
