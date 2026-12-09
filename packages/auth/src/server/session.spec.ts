import { describe, expect, it } from 'vitest'

import {
    apiKeyCredentialOfSession,
    applySessionCredential,
    fallbackSessionFacts,
    mfaMethodsOf,
} from './session'

const session = {
    session: { id: 's-1' },
    user: { id: 'u-1', role: 'superAdmin', twoFactorEnabled: false },
}

describe('session credential facts', () => {
    it('caps the role and attaches the key’s scope and recorded permissions (AUTH-056)', () => {
        const resolved = applySessionCredential(session, {
            apiKey: {
                role: 'viewer',
                scope: { type: 'project', projectId: 'p-1' },
                permissions: ['project:read'],
            },
            mfa: { totp: true, passkey: false },
        })

        expect(resolved.user.role).toBe('viewer')
        expect(apiKeyCredentialOfSession(resolved)).toEqual({
            role: 'viewer',
            scope: { type: 'project', projectId: 'p-1' },
            permissions: ['project:read'],
        })
        expect(mfaMethodsOf(resolved)).toEqual({ totp: true, passkey: false })
        // The original session is not mutated.
        expect(session.user.role).toBe('superAdmin')
    })

    it('leaves a browser session without a credential ceiling', () => {
        const resolved = applySessionCredential(session, {
            mfa: { totp: true, passkey: true },
        })

        expect(resolved.user.role).toBe('superAdmin')
        expect(apiKeyCredentialOfSession(resolved)).toBeNull()
        expect(mfaMethodsOf(resolved)).toEqual({ totp: true, passkey: true })
    })

    it('reads enrolled factors from the session, falling back to Better Auth’s column', () => {
        expect(mfaMethodsOf(session)).toEqual({ totp: false, passkey: false })
        expect(
            mfaMethodsOf({
                ...session,
                user: { ...session.user, twoFactorEnabled: true },
            })
        ).toEqual({ totp: true, passkey: false })
        expect(fallbackSessionFacts(session)).toEqual({
            mfa: { totp: false, passkey: false },
        })
    })
})
