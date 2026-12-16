import type {
    PlatformSecretKind,
    PlatformSecretView,
} from '@deployer/bff-contracts/modules/secrets-providers'
import {
    PLATFORM_SECRET_KEY_PATTERN,
    PLATFORM_SECRET_MAX_VALUE_BYTES,
} from '@deployer/bff-contracts/modules/secrets-providers'

export const PLATFORM_SECRET_KINDS: readonly PlatformSecretKind[] = [
    'string',
    'secret',
    'file',
]

export const PLATFORM_SECRET_KIND_LABEL: Record<PlatformSecretKind, string> = {
    string: 'String',
    secret: 'Secret',
    file: 'File',
}

export function platformSecretScopeLabel(
    view: Pick<PlatformSecretView, 'projectId' | 'environmentId'>
): string {
    if (view.environmentId !== null) return 'Environment'
    if (view.projectId !== null) return 'Project'
    return 'Organization'
}

export function platformSecretValueBytes(value: string): number {
    return new TextEncoder().encode(value).length
}

export interface PlatformSecretForm {
    readonly key: string
    readonly kind: PlatformSecretKind
    readonly value: string
    readonly description: string
    readonly projectId: string
    readonly environmentId: string
}

export type PlatformSecretFormErrors = Partial<
    Record<
        'key' | 'value' | 'projectId' | 'environmentId' | 'description',
        string
    >
>

export function emptyPlatformSecretForm(): PlatformSecretForm {
    return {
        key: '',
        kind: 'secret',
        value: '',
        description: '',
        projectId: '',
        environmentId: '',
    }
}

const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The same rules the runtime enforces, so a bad form never reaches the server. */
export function platformSecretFormErrors(
    form: PlatformSecretForm
): PlatformSecretFormErrors {
    const errors: PlatformSecretFormErrors = {}
    const key = form.key.trim()
    if (!PLATFORM_SECRET_KEY_PATTERN.test(key)) {
        errors.key =
            'Use up to 200 characters starting with a letter or digit: letters, digits, dot, underscore, dash or slash'
    }
    const bytes = platformSecretValueBytes(form.value)
    const limit = PLATFORM_SECRET_MAX_VALUE_BYTES[form.kind]
    if (bytes > limit) {
        errors.value = `A ${form.kind} secret is at most ${String(limit)} bytes`
    } else if (
        (form.kind === 'secret' || form.kind === 'file') &&
        bytes === 0
    ) {
        errors.value = `A ${form.kind} secret cannot be empty`
    }
    const projectId = form.projectId.trim()
    const environmentId = form.environmentId.trim()
    if (projectId !== '' && !UUID.test(projectId)) {
        errors.projectId = 'Project id must be a UUID'
    }
    if (environmentId !== '' && !UUID.test(environmentId)) {
        errors.environmentId = 'Environment id must be a UUID'
    }
    if (environmentId !== '' && projectId === '') {
        errors.environmentId =
            'Set a project id before scoping to an environment'
    }
    if (form.description.trim().length > 500) {
        errors.description = 'Use at most 500 characters'
    }
    return errors
}

export function platformSecretCreateBody(form: PlatformSecretForm) {
    return {
        key: form.key.trim(),
        kind: form.kind,
        value: form.value,
        description:
            form.description.trim() === '' ? null : form.description.trim(),
        projectId: form.projectId.trim() === '' ? null : form.projectId.trim(),
        environmentId:
            form.environmentId.trim() === '' ? null : form.environmentId.trim(),
    }
}
