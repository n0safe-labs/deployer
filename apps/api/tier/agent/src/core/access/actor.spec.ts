import { describe, expect, it } from 'vitest'

import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { actorFromUserSession } from './actor'

const sessionOf = (
    user: Record<string, unknown>,
    session: Record<string, unknown> = { id: 'session-1' }
): UserSession =>
    ({
        user: { id: 'user-1', role: 'user', ...user },
        session,
    }) as unknown as UserSession

describe('actorFromUserSession', () => {
    it('maps a browser session to the authorization actor', () => {
        const actor = actorFromUserSession(
            sessionOf({
                id: 'user-1',
                role: 'admin',
                mfa: { totp: true, passkey: false },
            })
        )

        expect(actor).toEqual({
            id: 'user-1',
            role: 'admin',
            mfa: { totp: true, passkey: false },
        })
    })

    it('preserves the API-key credential ceiling alongside enrolled MFA factors', () => {
        const credential = {
            role: 'viewer',
            scope: { type: 'project' as const, projectId: 'project-1' },
            permissions: ['project:read' as const],
        }
        const actor = actorFromUserSession(
            sessionOf({
                id: 'user-1',
                role: 'viewer',
                credential,
                mfa: { totp: false, passkey: true },
            })
        )

        expect(actor.id).toBe('user-1')
        expect(actor.role).toBe('viewer')
        expect(actor.credential).toEqual(credential)
        expect(actor.mfa).toEqual({ totp: false, passkey: true })
    })

    it('defaults a missing role to member without inventing a ceiling', () => {
        const actor = actorFromUserSession(
            sessionOf({ id: 'user-1', role: undefined })
        )

        expect(actor.role).toBe('member')
        expect(actor.credential).toBeUndefined()
    })
})
