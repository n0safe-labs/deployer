import { randomUUID } from 'node:crypto'

import { beforeAll, describe, expect, it } from 'vitest'
import z from 'zod/v4'

import { createAuthenticatedSession } from '@deployer/shared/e2e-harness/authenticated-session'

import {
    getSharedApiRuntimeContext,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'

/**
 * `AUTH-041`: the account-creation and role-injection exploit paths fail on the real HTTP surface.
 *
 * Better Auth is mounted at `/api/auth` in this app (it imports `AuthModule`), so these are the same
 * endpoints a public caller reaches. The assertions are on the REFUSAL: a status that is an error, no
 * session cookie, and no account the attempted credentials can sign into. A 200 that merely ignored
 * `role` would still leave sign-up open.
 */
const sessionSchema = z.object({
    user: z.object({ id: z.string(), role: z.string() }),
})

describe('AUTH-041: public sign-up is closed and role is not client-writable', () => {
    let context: SharedApiRuntimeContext

    beforeAll(async () => {
        context = await getSharedApiRuntimeContext()
    }, 120_000)

    it.each([
        ['without a role', undefined],
        ['with an injected superAdmin role', 'superAdmin'],
        ['with an injected admin role', 'admin'],
    ] as const)(
        'refuses POST /api/auth/sign-up/email %s',
        async (_label, role) => {
            const email = `signup-${randomUUID()}@e2e.deployer.test`
            const password = `signup-${randomUUID()}`

            const response = await context.http
                .post('/api/auth/sign-up/email')
                .send({
                    email,
                    password,
                    name: 'Signup Attempt',
                    ...(role === undefined ? {} : { role }),
                })

            expect(response.status).toBeGreaterThanOrEqual(400)
            // A refusal that still handed out a session would be an account by another name.
            const cookies = response.headers['set-cookie'] ?? []
            expect(
                (Array.isArray(cookies) ? cookies : [cookies]).some((cookie) =>
                    cookie.includes('session_token')
                )
            ).toBe(false)

            // No usable account was created: the same credentials cannot sign in.
            const signIn = await context.betterAuth.api.signInEmail({
                body: { email, password },
                asResponse: true,
            })
            expect(signIn.status).not.toBe(200)
        }
    )

    it('ignores a role sent to /api/auth/update-user by a signed-in viewer', async () => {
        const viewer = await createAuthenticatedSession(context, {
            role: 'viewer',
        })

        await context.http
            .post('/api/auth/update-user')
            .set('cookie', viewer.cookie)
            .send({ name: 'E2E Escalation Attempt', role: 'superAdmin' })

        const response = await context.http
            .get('/api/auth/get-session')
            .set('cookie', viewer.cookie)
            .expect(200)

        const body = sessionSchema.parse(response.body)
        // The column is `input: false`: the write is dropped, not honoured.
        expect(body.user.role).toBe('viewer')
        expect(body.user.id).toBe(viewer.userId)
    })
})
