import { describe, expect, it } from 'vitest'

import {
    buildPreviewProtectionBindingInput,
    PREVIEW_PROTECTION_MODE_OPTIONS,
    PROTECTION_VALIDATION,
    previewProtectionModeLabel,
    previewProtectionTokenLabel,
    previewProtectionTokenStatusLabel,
    type PreviewProtectionBindingForm,
} from './protection-bindings'

const SERVICE_ID = '8f8f8f8f-8f8f-4f8f-8f8f-8f8f8f8f8f8f'
const MIDDLEWARE_ID = '3f1c3f64-1c9f-4a5d-9d6e-2a1f8f9d7b11'

function form(
    overrides: Partial<PreviewProtectionBindingForm> = {}
): PreviewProtectionBindingForm {
    return {
        mode: 'sign-in',
        authProviderRef: 'authentik',
        middlewareDefinitionId: MIDDLEWARE_ID,
        routerName: '',
        token: '',
        tokenStatus: 'active',
        enabled: true,
        ...overrides,
    }
}

describe('the protection binding vocabulary', () => {
    it('labels modes and token statuses', () => {
        expect(
            PREVIEW_PROTECTION_MODE_OPTIONS.map((entry) => entry.value)
        ).toEqual(['sign-in', 'token'])
        expect(previewProtectionModeLabel('sign-in')).toBe('People who sign in')
        expect(previewProtectionModeLabel('token')).toBe(
            'People with a link token'
        )
        expect(previewProtectionTokenStatusLabel('active')).toBe('Active')
        expect(previewProtectionTokenStatusLabel('revoked')).toBe('Revoked')
    })

    it('reports the token state without ever naming a token value', () => {
        expect(
            previewProtectionTokenLabel({
                mode: 'sign-in',
                tokenConfigured: false,
                tokenStatus: 'active',
            })
        ).toBe('Not used')
        expect(
            previewProtectionTokenLabel({
                mode: 'token',
                tokenConfigured: false,
                tokenStatus: 'active',
            })
        ).toBe('Not configured')
        expect(
            previewProtectionTokenLabel({
                mode: 'token',
                tokenConfigured: true,
                tokenStatus: 'revoked',
            })
        ).toBe('Stored (hashed) · Revoked')
    })
})

describe('the protection binding form mapping', () => {
    it('refuses a sign-in binding without an auth provider reference', () => {
        expect(
            buildPreviewProtectionBindingInput(
                SERVICE_ID,
                form({ authProviderRef: '  ' })
            )
        ).toEqual({
            input: null,
            error: PROTECTION_VALIDATION.authProviderRequired,
        })
    })

    it('requires a UUID middleware definition id', () => {
        expect(
            buildPreviewProtectionBindingInput(
                SERVICE_ID,
                form({ middlewareDefinitionId: ' ' })
            )
        ).toEqual({
            input: null,
            error: PROTECTION_VALIDATION.middlewareRequired,
        })
        expect(
            buildPreviewProtectionBindingInput(
                SERVICE_ID,
                form({ middlewareDefinitionId: 'not-a-uuid' })
            )
        ).toEqual({
            input: null,
            error: PROTECTION_VALIDATION.middlewareInvalid,
        })
    })

    it('maps a sign-in binding without token fields', () => {
        expect(
            buildPreviewProtectionBindingInput(
                SERVICE_ID,
                form({
                    mode: 'sign-in',
                    authProviderRef: ' authentik ',
                    routerName: ' preview-auth ',
                    token: 'ignored',
                    tokenStatus: 'revoked',
                    enabled: false,
                })
            )
        ).toEqual({
            input: {
                serviceId: SERVICE_ID,
                mode: 'sign-in',
                authProviderRef: 'authentik',
                middlewareDefinitionId: MIDDLEWARE_ID,
                routerName: 'preview-auth',
                enabled: false,
            },
            error: null,
        })
    })

    it('keeps the raw token and token status for token mode, omitting blanks', () => {
        expect(
            buildPreviewProtectionBindingInput(
                SERVICE_ID,
                form({
                    mode: 'token',
                    authProviderRef: '',
                    token: '  secret token  ',
                    tokenStatus: 'revoked',
                })
            )
        ).toEqual({
            input: {
                serviceId: SERVICE_ID,
                mode: 'token',
                middlewareDefinitionId: MIDDLEWARE_ID,
                token: '  secret token  ',
                tokenStatus: 'revoked',
                enabled: true,
            },
            error: null,
        })
        expect(
            buildPreviewProtectionBindingInput(
                SERVICE_ID,
                form({
                    mode: 'token',
                    authProviderRef: 'oauth',
                    token: '',
                    tokenStatus: 'active',
                })
            )
        ).toEqual({
            input: {
                serviceId: SERVICE_ID,
                mode: 'token',
                authProviderRef: 'oauth',
                middlewareDefinitionId: MIDDLEWARE_ID,
                tokenStatus: 'active',
                enabled: true,
            },
            error: null,
        })
    })
})
