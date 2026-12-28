import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    assertRemoteSessionKeyRing,
    authClientSource,
    authModeFromEnv,
    resolveAuthModuleOptions,
} from './auth-mode'

/** The three settings as the plain values the boot rule reads. */
const envOf = (values: Record<string, unknown>) => values

describe('authModeFromEnv', () => {
    it('defaults to local when AUTH_PROVIDER is unset', () => {
        expect(authModeFromEnv(envOf({}))).toEqual({ kind: 'local' })
    })

    it('accepts an explicit local', () => {
        expect(authModeFromEnv(envOf({ AUTH_PROVIDER: 'local' }))).toEqual({
            kind: 'local',
        })
    })

    it('accepts remote with an http(s) URL', () => {
        expect(
            authModeFromEnv(
                envOf({
                    AUTH_PROVIDER: 'remote',
                    AUTH_SERVICE_URL: 'http://svc-identity:3102',
                })
            )
        ).toEqual({ kind: 'remote', url: 'http://svc-identity:3102' })

        expect(
            authModeFromEnv(
                envOf({
                    AUTH_PROVIDER: 'remote',
                    AUTH_SERVICE_URL: 'https://identity.example.com/',
                })
            )
        ).toEqual({ kind: 'remote', url: 'https://identity.example.com' })
    })

    it('refuses remote without AUTH_SERVICE_URL', () => {
        expect(() =>
            authModeFromEnv(envOf({ AUTH_PROVIDER: 'remote' }))
        ).toThrow(/AUTH_SERVICE_URL/)
    })

    it('refuses a URL without an http(s) scheme', () => {
        expect(() =>
            authModeFromEnv(
                envOf({
                    AUTH_PROVIDER: 'remote',
                    AUTH_SERVICE_URL: 'svc-identity:3102',
                })
            )
        ).toThrow(/http:\/\/ or https:\/\//)
    })

    it('refuses remote on identity: identity keeps local auth', () => {
        expect(() =>
            authModeFromEnv(
                envOf({
                    AUTH_PROVIDER: 'remote',
                    AUTH_SERVICE_URL: 'http://svc-identity:3102',
                    DB_SERVICE: 'identity',
                })
            )
        ).toThrow(/identity is the auth authority/)
    })

    it('refuses local on a non-identity database', () => {
        expect(() =>
            authModeFromEnv(envOf({ DB_SERVICE: 'project' }))
        ).toThrow(/AUTH_PROVIDER=remote/)
    })

    it('allows local on identity', () => {
        expect(authModeFromEnv(envOf({ DB_SERVICE: 'identity' }))).toEqual({
            kind: 'local',
        })
    })

    it('allows a non-identity service that selected remote', () => {
        expect(
            authModeFromEnv(
                envOf({
                    DB_SERVICE: 'project',
                    AUTH_PROVIDER: 'remote',
                    AUTH_SERVICE_URL: 'http://svc-identity:3102',
                })
            )
        ).toEqual({ kind: 'remote', url: 'http://svc-identity:3102' })
    })

    it('refuses an unknown provider value instead of guessing', () => {
        expect(() =>
            authModeFromEnv(envOf({ AUTH_PROVIDER: 'database' }))
        ).toThrow(/AUTH_PROVIDER must be "local" or "remote"/)
    })
})

describe('authClientSource', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('prefers SERVICE_NAME, then OTEL_SERVICE_NAME', () => {
        vi.stubEnv('SERVICE_NAME', 'bff-1')
        vi.stubEnv('OTEL_SERVICE_NAME', 'otel-bff')
        expect(authClientSource(envOf({ DB_SERVICE: 'project' }))).toBe('bff-1')

        vi.stubEnv('SERVICE_NAME', '')
        expect(authClientSource(envOf({ DB_SERVICE: 'project' }))).toBe(
            'otel-bff'
        )

        vi.stubEnv('OTEL_SERVICE_NAME', '')
        expect(authClientSource(envOf({ DB_SERVICE: 'project' }))).toBe(
            'svc-project'
        )

        expect(authClientSource(envOf({}))).toBe('svc-api')
    })
})

describe('resolveAuthModuleOptions', () => {
    it('returns null in remote mode WITHOUT invoking buildLocal', async () => {
        const buildLocal = vi.fn(() => Promise.resolve({ auth: 'local' }))
        await expect(
            resolveAuthModuleOptions(
                { kind: 'remote', url: 'http://svc-identity:3102' },
                buildLocal
            )
        ).resolves.toBeNull()
        expect(buildLocal).not.toHaveBeenCalled()
    })

    it('returns what buildLocal produces in local mode', async () => {
        const buildLocal = vi.fn(() => Promise.resolve({ auth: 'local' }))
        await expect(
            resolveAuthModuleOptions({ kind: 'local' }, buildLocal)
        ).resolves.toEqual({ auth: 'local' })
        expect(buildLocal).toHaveBeenCalledTimes(1)
    })
})

describe('assertRemoteSessionKeyRing', () => {
    it('refuses remote verification config when the session key ring is missing', () => {
        expect(() => assertRemoteSessionKeyRing(null)).toThrow(
            'Cannot enable AUTH_PROVIDER=remote: node has no session purpose key to verify session tokens'
        )
    })

    it('refuses remote verification config when the current key is empty', () => {
        expect(() =>
            assertRemoteSessionKeyRing({
                generation: 2,
                current: '',
                previous: [],
            })
        ).toThrow(/empty current key/)
        expect(() =>
            assertRemoteSessionKeyRing({
                generation: 2,
                current: '   ',
                previous: [],
            })
        ).toThrow(/empty current key/)
    })

    it('refuses an invalid generation', () => {
        expect(() =>
            assertRemoteSessionKeyRing({
                generation: 0,
                current: '11'.repeat(32),
                previous: [],
            })
        ).toThrow(/invalid generation/)
        expect(() =>
            assertRemoteSessionKeyRing({
                generation: '1',
                current: '11'.repeat(32),
                previous: [],
            })
        ).toThrow(/invalid generation/)
    })

    it('accepts a ring with a current key and generation', () => {
        expect(() =>
            assertRemoteSessionKeyRing({
                generation: 2,
                current: '11'.repeat(32),
                previous: [],
            })
        ).not.toThrow()
    })
})
