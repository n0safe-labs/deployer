import { describe, expect, it, vi } from 'vitest'

// Expose endpoint handlers for direct driving; the real `createAuthEndpoint` returns a callable
// wrapper, which cannot be handed a fake context.
vi.mock('better-auth/api', () => ({
    createAuthEndpoint: vi.fn((path, config, handler) => ({
        path,
        config,
        handler,
    })),
    createAuthMiddleware: vi.fn((handler) => handler),
    sessionMiddleware: vi.fn(),
}))

import { devAuthDoors } from './auth/auth'
import { loginAsPlugin } from './plugins/loginAs'
import { masterTokenPlugin } from './plugins/masterTokenAuth/masterTokenAuth'

const KEY = 'dev-fallback-key'
const EMAIL = 'admin@admin.com'

/**
 * `AUTH-003` / `AUTH-043`: the master-token and login-as doors are absent outside development.
 *
 * The exploit is a production instance holding `DEV_AUTH_KEY`: `Authorization: Bearer <key>` used
 * to yield a superAdmin session on every endpoint, and `login-as` minted a cookie for any user id.
 * These cases assert the decision, and that a disabled/absent door cannot match the same request —
 * not the happy path of a key that happens to be wrong.
 */
describe('devAuthDoors', () => {
    it('registers neither door in production, even with the key, the flag and the master email', () => {
        expect(
            devAuthDoors({
                NODE_ENV: 'production',
                DEV_AUTH_KEY: KEY,
                ENABLE_MASTER_TOKEN: true,
                DEFAULT_ADMIN_EMAIL: EMAIL,
            })
        ).toEqual({ masterToken: false, loginAs: false })
    })

    it('registers both doors in development with the key, the flag and the master email', () => {
        expect(
            devAuthDoors({
                NODE_ENV: 'development',
                DEV_AUTH_KEY: KEY,
                ENABLE_MASTER_TOKEN: true,
                DEFAULT_ADMIN_EMAIL: EMAIL,
            })
        ).toEqual({ masterToken: true, loginAs: true })
    })

    it('requires the explicit flag for the master token', () => {
        expect(
            devAuthDoors({
                NODE_ENV: 'test',
                DEV_AUTH_KEY: KEY,
                DEFAULT_ADMIN_EMAIL: EMAIL,
            }).masterToken
        ).toBe(false)
    })

    it('requires a non-empty key for either door', () => {
        expect(
            devAuthDoors({
                NODE_ENV: 'development',
                DEV_AUTH_KEY: '',
                ENABLE_MASTER_TOKEN: true,
                DEFAULT_ADMIN_EMAIL: EMAIL,
            })
        ).toEqual({ masterToken: false, loginAs: false })
    })
})

describe('a door that was not registered cannot authenticate', () => {
    it('the master-token matcher refuses the Bearer key when disabled', () => {
        const plugin = masterTokenPlugin({
            devAuthKey: KEY,
            enabled: false,
            masterEmail: EMAIL,
        })
        const matcher = plugin.hooks?.before?.[0]?.matcher
        expect(matcher).toBeTypeOf('function')

        const refused = matcher?.({
            path: '/get-session',
            headers: new Headers({ authorization: `Bearer ${KEY}` }),
        } as never)
        expect(refused).toBe(false)
    })

    it('login-as answers 403 even with the valid Bearer key when disabled', async () => {
        const plugin = loginAsPlugin({ devAuthKey: KEY, enabled: false })
        const handler = (
            plugin.endpoints as unknown as Record<
                string,
                { handler: (ctx: unknown) => Promise<unknown> }
            >
        ).loginAs?.handler
        expect(handler).toBeTypeOf('function')

        const answer = await handler?.({
            request: {
                headers: new Headers({ authorization: `Bearer ${KEY}` }),
            },
            body: { userId: 'victim-1' },
            json: (payload: unknown, init?: unknown) => ({ payload, init }),
        })

        expect(answer).toMatchObject({ init: { status: 403 } })
    })
})
