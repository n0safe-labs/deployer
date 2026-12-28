import { describe, expect, it } from 'vitest'

import {
    apiKeyCredentialOfSession,
    applySessionCredential,
    fallbackSessionFacts,
    mfaMethodsOf,
    sessionOrganizationIdOf,
    type SessionLike,
} from './session'

const session: SessionLike = {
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

    it('reads the effective organization from activeOrganizationId first, then organizationId', () => {
        expect(
            sessionOrganizationIdOf({
                session: {
                    activeOrganizationId: '  org-active  ',
                    organizationId: 'org-other',
                },
            })
        ).toBe('org-active')
        expect(
            sessionOrganizationIdOf({
                session: { organizationId: 'org-other' },
            })
        ).toBe('org-other')
        expect(
            sessionOrganizationIdOf({
                session: { activeOrganizationId: 'bad org!', organizationId: 'org-other' },
            })
        ).toBe('org-other')
        expect(
            sessionOrganizationIdOf({
                session: { activeOrganizationId: 'x'.repeat(65) },
            })
        ).toBeNull()
        expect(sessionOrganizationIdOf({ session: null })).toBeNull()
        expect(sessionOrganizationIdOf(null)).toBeNull()
        expect(sessionOrganizationIdOf(undefined)).toBeNull()
    })

    it('applies the effective organization immutably and leaves the session unchanged when absent', () => {
        const resolved = applySessionCredential(session, {
            mfa: { totp: false, passkey: false },
            organizationId: '  org-1  ',
        })

        expect(resolved.session.activeOrganizationId).toBe('org-1')
        expect('activeOrganizationId' in session.session).toBe(false)
        expect(resolved).not.toBe(session)

        const cleared = applySessionCredential(
            { ...session, session: { ...session.session, activeOrganizationId: 'org-1' } },
            { organizationId: null }
        )
        expect(cleared.session.activeOrganizationId).toBeNull()

        const invalid = applySessionCredential(session, { organizationId: 'bad org!' })
        expect(invalid.session.activeOrganizationId).toBeNull()

        const unchanged = applySessionCredential(session, {
            mfa: { totp: true, passkey: false },
        })
        expect('activeOrganizationId' in unchanged.session).toBe(false)
    })

    it('includes a valid active organization in fallback facts and omits it otherwise', () => {
        expect(
            fallbackSessionFacts({
                ...session,
                session: { ...session.session, activeOrganizationId: ' org-1 ' },
            })
        ).toEqual({
            mfa: { totp: false, passkey: false },
            organizationId: 'org-1',
        })
        expect(
            fallbackSessionFacts({
                ...session,
                session: { ...session.session, activeOrganizationId: 'bad org!' },
            })
        ).toEqual({
            mfa: { totp: false, passkey: false },
        })
    })
})
