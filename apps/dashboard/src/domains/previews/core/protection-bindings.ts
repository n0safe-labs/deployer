import type {
    PreviewProtectionBinding,
    UpsertPreviewProtectionBindingInput,
} from '@deployer/bff-contracts/modules/previews'

export type PreviewProtectionMode = PreviewProtectionBinding['mode']
export type PreviewProtectionTokenStatus =
    PreviewProtectionBinding['tokenStatus']

export const PREVIEW_PROTECTION_MODE_OPTIONS: readonly {
    value: PreviewProtectionMode
    label: string
}[] = [
    { value: 'sign-in', label: 'People who sign in' },
    { value: 'token', label: 'People with a link token' },
]

export function previewProtectionModeLabel(
    mode: PreviewProtectionMode
): string {
    return (
        PREVIEW_PROTECTION_MODE_OPTIONS.find((entry) => entry.value === mode)
            ?.label ?? 'Unknown protection'
    )
}

export const PREVIEW_PROTECTION_TOKEN_STATUS_OPTIONS: readonly {
    value: PreviewProtectionTokenStatus
    label: string
}[] = [
    { value: 'active', label: 'Active' },
    { value: 'revoked', label: 'Revoked' },
]

export function previewProtectionTokenStatusLabel(
    status: PreviewProtectionTokenStatus
): string {
    return (
        PREVIEW_PROTECTION_TOKEN_STATUS_OPTIONS.find(
            (entry) => entry.value === status
        )?.label ?? 'Unknown status'
    )
}

/**
 * What the binding proves about the token. The view only carries
 * `tokenConfigured` and `tokenStatus`; a token value is never returned.
 */
export function previewProtectionTokenLabel(
    binding: Pick<
        PreviewProtectionBinding,
        'mode' | 'tokenConfigured' | 'tokenStatus'
    >
): string {
    if (binding.mode !== 'token') return 'Not used'
    if (!binding.tokenConfigured) return 'Not configured'
    return `Stored (hashed) · ${previewProtectionTokenStatusLabel(binding.tokenStatus)}`
}

export interface PreviewProtectionBindingForm {
    mode: PreviewProtectionMode
    authProviderRef: string
    middlewareDefinitionId: string
    routerName: string
    token: string
    tokenStatus: PreviewProtectionTokenStatus
    enabled: boolean
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const PROTECTION_VALIDATION = {
    authProviderRequired:
        'Enter an auth provider reference for sign-in protection.',
    middlewareRequired: 'Enter the Traefik middleware definition id.',
    middlewareInvalid: 'Enter a UUID for the Traefik middleware definition.',
} as const

/**
 * Validate the form and map it to the upsert body.
 *
 * Token mode keeps the raw token (secrets are not trimmed) and sends
 * `tokenStatus`; sign-in mode never sends token fields. Blank optional
 * strings are omitted so the server can keep existing/default values.
 */
export function buildPreviewProtectionBindingInput(
    serviceId: string,
    form: PreviewProtectionBindingForm
):
    | { input: UpsertPreviewProtectionBindingInput; error: null }
    | { input: null; error: string } {
    const authProviderRef = form.authProviderRef.trim()
    if (form.mode === 'sign-in' && authProviderRef === '') {
        return {
            input: null,
            error: PROTECTION_VALIDATION.authProviderRequired,
        }
    }
    const middlewareDefinitionId = form.middlewareDefinitionId.trim()
    if (middlewareDefinitionId === '') {
        return {
            input: null,
            error: PROTECTION_VALIDATION.middlewareRequired,
        }
    }
    if (!UUID_PATTERN.test(middlewareDefinitionId)) {
        return {
            input: null,
            error: PROTECTION_VALIDATION.middlewareInvalid,
        }
    }
    const routerName = form.routerName.trim()
    const base = {
        serviceId,
        mode: form.mode,
        middlewareDefinitionId,
        enabled: form.enabled,
        ...(authProviderRef === '' ? {} : { authProviderRef }),
        ...(routerName === '' ? {} : { routerName }),
    }
    if (form.mode === 'token') {
        return {
            input: {
                ...base,
                tokenStatus: form.tokenStatus,
                ...(form.token === '' ? {} : { token: form.token }),
            },
            error: null,
        }
    }
    return { input: base, error: null }
}
