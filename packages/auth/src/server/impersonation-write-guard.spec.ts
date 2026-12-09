import { describe, expect, it } from 'vitest'

import {
    IMPERSONATED_WRITE_PATHS,
    isImpersonatedWrite,
} from './impersonation-write-guard'

describe('isImpersonatedWrite', () => {
    it('refuses credential writes in a read-only impersonated session', () => {
        for (const path of [
            '/change-email',
            '/change-password',
            '/delete-user',
            '/two-factor/generate-backup-codes',
            '/passkey/generate-register-options',
            '/api-key/create',
        ]) {
            expect(
                isImpersonatedWrite(path, {
                    impersonatedBy: 'admin-1',
                    impersonationWrites: false,
                })
            ).toBe(true)
        }
    })

    it('allows writes after the passkey step-up flag', () => {
        expect(
            isImpersonatedWrite('/change-email', {
                impersonatedBy: 'admin-1',
                impersonationWrites: true,
            })
        ).toBe(false)
    })

    it('never affects a normal session', () => {
        expect(isImpersonatedWrite('/change-email', null)).toBe(false)
        expect(
            isImpersonatedWrite('/change-email', { impersonatedBy: null })
        ).toBe(false)
    })

    it('allows reads, sign-out and the impersonation controls', () => {
        for (const path of [
            '/get-session',
            '/list-sessions',
            '/passkey/list-user-passkeys',
            '/sign-out',
            '/stop-impersonating',
            '/enable-impersonation-writes',
        ]) {
            expect(
                isImpersonatedWrite(path, {
                    impersonatedBy: 'admin-1',
                    impersonationWrites: false,
                })
            ).toBe(false)
        }
    })

    it('keeps the credential-write list non-empty and absolute', () => {
        expect(IMPERSONATED_WRITE_PATHS.length).toBeGreaterThan(0)
        for (const path of IMPERSONATED_WRITE_PATHS) {
            expect(path.startsWith('/')).toBe(true)
        }
    })
})
