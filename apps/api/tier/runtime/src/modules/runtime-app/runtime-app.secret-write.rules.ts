import type {
    RuntimeSecretBindInput,
    RuntimeSecretWriteInput,
} from '@deployer/runtime-app-contracts'

export const APP_SECRET_REF_PREFIX = 'app-secret:'

export const APP_SECRET_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{0,127}$/

export const RUNTIME_APP_SECRET_WRITE_QUOTA_PER_SERVICE = 32
export const RUNTIME_APP_SECRET_BINDING_QUOTA_PER_DEPLOYMENT = 32
export const RUNTIME_APP_SECRET_BIND_DEFAULT_TTL_SECONDS = 3600
export const RUNTIME_APP_SECRET_BIND_MIN_TTL_SECONDS = 60
export const RUNTIME_APP_SECRET_BIND_MAX_TTL_SECONDS = 2_592_000
export const RUNTIME_APP_SECRET_MAX_VALUE_BYTES = 65_536

const RESERVED_NAME_PREFIXES = [
    'DEPLOYER_',
    'PLATFORM_',
    'platform.',
    'platform-secret:',
    'platform://',
    'secret:',
    'env:',
] as const

export const appSecretRef = (name: string): string =>
    `${APP_SECRET_REF_PREFIX}${name}`

export const parseAppSecretRef = (ref: string): string | null => {
    if (!ref.startsWith(APP_SECRET_REF_PREFIX)) return null
    const name = ref.slice(APP_SECRET_REF_PREFIX.length)
    return APP_SECRET_NAME_PATTERN.test(name) ? name : null
}

export const isReservedAppSecretName = (name: string): boolean =>
    RESERVED_NAME_PREFIXES.some((prefix) => name.startsWith(prefix))

export type AppSecretNameValidation =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason: 'invalid_secret_name' | 'reserved_secret_name'
      }

export function validateAppSecretName(name: string): AppSecretNameValidation {
    if (isReservedAppSecretName(name)) {
        return { ok: false, reason: 'reserved_secret_name' }
    }
    if (!APP_SECRET_NAME_PATTERN.test(name)) {
        return { ok: false, reason: 'invalid_secret_name' }
    }
    return { ok: true }
}

export type AppSecretValueValidation =
    | { readonly ok: true; readonly sizeBytes: number }
    | { readonly ok: false; readonly reason: 'invalid_secret_value' }

export function validateAppSecretValue(
    value: string
): AppSecretValueValidation {
    if (typeof value !== 'string' || value.length === 0) {
        return { ok: false, reason: 'invalid_secret_value' }
    }
    const sizeBytes = Buffer.byteLength(value, 'utf8')
    if (sizeBytes <= 0 || sizeBytes > RUNTIME_APP_SECRET_MAX_VALUE_BYTES) {
        return { ok: false, reason: 'invalid_secret_value' }
    }
    return { ok: true, sizeBytes }
}

export function normalizeBindTtlSeconds(
    expiresSeconds: number | undefined
):
    | { readonly ok: true; readonly seconds: number }
    | { readonly ok: false; readonly reason: 'invalid_expires_seconds' } {
    const seconds =
        expiresSeconds ?? RUNTIME_APP_SECRET_BIND_DEFAULT_TTL_SECONDS
    if (
        !Number.isInteger(seconds) ||
        seconds < RUNTIME_APP_SECRET_BIND_MIN_TTL_SECONDS ||
        seconds > RUNTIME_APP_SECRET_BIND_MAX_TTL_SECONDS
    ) {
        return { ok: false, reason: 'invalid_expires_seconds' }
    }
    return { ok: true, seconds }
}

export function validateWriteInput(input: RuntimeSecretWriteInput):
    | {
          readonly ok: true
          readonly ref: string
          readonly sizeBytes: number
      }
    | {
          readonly ok: false
          readonly reason:
              | 'invalid_secret_name'
              | 'reserved_secret_name'
              | 'invalid_secret_value'
      } {
    const name = validateAppSecretName(input.name)
    if (!name.ok) return name
    const value = validateAppSecretValue(input.value)
    if (!value.ok) return value
    return {
        ok: true,
        ref: appSecretRef(input.name),
        sizeBytes: value.sizeBytes,
    }
}

export function validateBindInput(input: RuntimeSecretBindInput):
    | {
          readonly ok: true
          readonly ref: string
          readonly bindingName: string
          readonly expiresSeconds: number
      }
    | {
          readonly ok: false
          readonly reason:
              | 'invalid_secret_name'
              | 'reserved_secret_name'
              | 'invalid_expires_seconds'
      } {
    const name = validateAppSecretName(input.name)
    if (!name.ok) return name
    const bindingName = input.bindingName ?? input.name
    if (!APP_SECRET_NAME_PATTERN.test(bindingName)) {
        return { ok: false, reason: 'invalid_secret_name' }
    }
    const ttl = normalizeBindTtlSeconds(input.expiresSeconds)
    if (!ttl.ok) return ttl
    return {
        ok: true,
        ref: appSecretRef(input.name),
        bindingName,
        expiresSeconds: ttl.seconds,
    }
}
