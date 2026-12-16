import { describe, expect, it } from 'vitest'

import {
    credentialErrorMessage,
    credentialRefusalCode,
    credentialRefusalMessage,
} from './credential-errors'
import {
    emailChangeGate,
    forgotViewState,
    resetFailureCode,
    resetFailureCopy,
} from './recovery-model'

describe('forgotViewState', () => {
    it('keeps queued delivery honest and does not claim SMTP sent', () => {
        const view = forgotViewState({
            accepted: true,
            delivery: 'queued',
            reason: null,
            manualPath: null,
        })
        expect(view.kind).toBe('queued')
        expect(view.body).toContain('If an account exists')
        expect(view.manualPath).toBeNull()
    })

    it('surfaces the typed unavailable reason and manual path', () => {
        const view = forgotViewState({
            accepted: true,
            delivery: 'unavailable',
            reason: 'mail_transport_missing: smtp_not_configured',
            manualPath: 'ask an administrator',
        })
        expect(view.kind).toBe('unavailable')
        expect(view.reason).toBe('mail_transport_missing: smtp_not_configured')
        expect(view.manualPath).toBe('ask an administrator')
    })
})

describe('resetFailureCode', () => {
    it('classifies missing token, invalid token, policy and rate limits', () => {
        expect(resetFailureCode(null, false)).toBe('missing-token')
        expect(
            resetFailureCode({ status: 400, code: 'INVALID_TOKEN' }, true)
        ).toBe('invalid-token')
        expect(
            resetFailureCode(
                { status: 400, body: { code: 'PASSWORD_TOO_SHORT' } },
                true
            )
        ).toBe('password-policy')
        expect(
            resetFailureCode(
                {
                    status: 409,
                    code: 'CONFLICT',
                    message: 'too many reset attempts',
                },
                true
            )
        ).toBe('rate-limited')
        expect(resetFailureCode({ status: 500 }, true)).toBe('unknown')
    })

    it('maps each failure to user-safe copy', () => {
        expect(resetFailureCopy('invalid-token').title).toContain('reset link')
        expect(resetFailureCopy('rate-limited').title).toContain('Too many')
        expect(resetFailureCopy('missing-token').title).toContain('No reset')
    })
})

describe('credentialRefusalCode', () => {
    it('maps reauth, last passkey, invalid password and rate limit', () => {
        expect(credentialRefusalCode({ code: 'LAST_PASSKEY' })).toBe(
            'last-passkey'
        )
        expect(credentialRefusalCode({ code: 'REAUTH_REQUIRED' })).toBe(
            'reauth-required'
        )
        expect(
            credentialRefusalCode({
                message: 'step-up required: verify with a passkey',
            })
        ).toBe('reauth-required')
        expect(credentialRefusalCode({ code: 'INVALID_PASSWORD' })).toBe(
            'invalid-password'
        )
        expect(credentialRefusalCode({ status: 429 })).toBe('rate-limited')
        expect(credentialRefusalCode({ status: 500 })).toBe('unknown')
    })

    it('returns distinct messages without leaking provider copy', () => {
        expect(credentialRefusalMessage('last-passkey')).toContain(
            'last passkey'
        )
        expect(credentialRefusalMessage('reauth-required')).toContain('passkey')
        expect(credentialRefusalMessage('invalid-password')).toContain(
            'password'
        )
        expect(
            credentialErrorMessage({
                code: 'INVALID_PASSWORD',
                message: 'raw provider text',
            })
        ).not.toContain('raw provider text')
    })
})

describe('emailChangeGate', () => {
    it('only enables email change when the server says mail is configured', () => {
        expect(emailChangeGate(null).available).toBe(false)
        expect(
            emailChangeGate({
                mailTransport: 'unavailable',
                reason: 'mail_transport_missing: smtp_not_configured',
                emailChangeAvailable: false,
            })
        ).toMatchObject({
            available: false,
            reason: 'mail_transport_missing: smtp_not_configured',
        })
        expect(
            emailChangeGate({
                mailTransport: 'configured',
                reason: null,
                emailChangeAvailable: true,
            }).available
        ).toBe(true)
    })
})
