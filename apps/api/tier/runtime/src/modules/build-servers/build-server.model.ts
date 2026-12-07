import z from 'zod/v4'

import {
    decryptSecret,
    encryptSecret,
    isSealedValue,
} from '@deployer/nest-schema/codecs/codec-registry'
import {
    buildServerConfigSchema,
    normalizeBuildServerUrl,
    parseBuildServerUrl,
    type BuildServerConfig,
    type BuildServerConfigView,
    type BuildServerUpdate,
} from '@deployer/runtime-contracts'

/**
 * FEAT-044 — the stored build-server document and its redacted view.
 *
 * The document lives in `app_config` as JSON so no migration is needed. The
 * three TLS values are sealed with the platform's existing column codec before
 * they reach the KV row; the read model never carries them, only whether one is
 * stored.
 */

export const BUILD_SERVER_CONFIG_KEY = 'deployment.build-server'
export const BUILD_SERVER_CONFIG_DESCRIPTION =
    'Remote Docker build server (FEAT-044)'

/** The persisted shape. Secrets are already sealed when this is stored. */
const storedBuildServerSchema = z.object({
    v: z.literal(1),
    enabled: z.boolean(),
    name: z.string().min(1).max(120),
    url: z.string().min(1).max(2_048),
    allowInsecure: z.boolean(),
    concurrency: z.number().int().min(1).max(10),
    fallbackPolicy: z.enum(['fail', 'local']),
    label: z.string().max(120).nullable(),
    caCertificate: z.string().nullable(),
    clientCertificate: z.string().nullable(),
    clientKey: z.string().nullable(),
})
export type StoredBuildServer = z.output<typeof storedBuildServerSchema>

export type BuildServerConfigRead =
    | { readonly state: 'absent' }
    | {
          readonly state: 'invalid'
          readonly reason: string
          readonly updatedAt: string | null
      }
    | {
          readonly state: 'ready'
          readonly config: BuildServerConfig
          readonly stored: StoredBuildServer
          readonly updatedAt: string | null
      }

export type StoredBuildServerRead =
    | { readonly state: 'absent' }
    | {
          readonly state: 'invalid'
          readonly reason: string
          readonly updatedAt: string | null
      }
    | {
          readonly state: 'ready'
          readonly stored: StoredBuildServer
          readonly updatedAt: string | null
      }

/** Seal a plaintext PEM value, leaving an empty value empty (there is nothing to conceal). */
function sealValue(value: string | null): string | null {
    if (value === null) return null
    if (value.trim() === '') return null
    return isSealedValue(value) ? value : encryptSecret(value)
}

function openValue(value: string | null): string | null {
    if (value === null || value.trim() === '') return null
    return decryptSecret(value)
}

/** The document written to `app_config`; never called with a value that will be logged. */
export function sealBuildServer(config: BuildServerConfig): StoredBuildServer {
    return {
        v: 1,
        enabled: config.enabled,
        name: config.name,
        url: config.url,
        allowInsecure: config.allowInsecure,
        concurrency: config.concurrency,
        fallbackPolicy: config.fallbackPolicy,
        label: config.label,
        caCertificate: sealValue(config.caCertificate),
        clientCertificate: sealValue(config.clientCertificate),
        clientKey: sealValue(config.clientKey),
    }
}

/** Open the TLS material for a connection. Throws when the stored envelope cannot be opened. */
export function openBuildServer(stored: StoredBuildServer): BuildServerConfig {
    return buildServerConfigSchema.parse({
        enabled: stored.enabled,
        name: stored.name,
        url: stored.url,
        allowInsecure: stored.allowInsecure,
        concurrency: stored.concurrency,
        fallbackPolicy: stored.fallbackPolicy,
        label: stored.label,
        caCertificate: openValue(stored.caCertificate),
        clientCertificate: openValue(stored.clientCertificate),
        clientKey: openValue(stored.clientKey),
    })
}

/** Parse a stored JSON value produced by `sealBuildServer`; null when it is not that shape. */
export function parseStoredBuildServer(
    value: string
): StoredBuildServer | null {
    try {
        const parsed: unknown = JSON.parse(value)
        const result = storedBuildServerSchema.safeParse(parsed)
        return result.success ? result.data : null
    } catch {
        return null
    }
}

const EMPTY_VIEW: BuildServerConfigView = {
    configured: false,
    enabled: false,
    name: '',
    url: '',
    allowInsecure: false,
    concurrency: 1,
    fallbackPolicy: 'fail',
    label: null,
    hasCaCertificate: false,
    hasClientCertificate: false,
    hasClientKey: false,
    configError: null,
    updatedAt: null,
}

function updatedAtOf(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

/**
 * The console read model. It reads the SEALED document, so this path does not
 * even decrypt the certificates: it reports only that they are present.
 */
export function buildServerView(
    read: StoredBuildServerRead,
    updatedAt: Date | string | null = null
): BuildServerConfigView {
    if (read.state === 'absent') return EMPTY_VIEW
    const stamp = updatedAtOf(read.updatedAt ?? updatedAt)
    if (read.state === 'invalid') {
        return {
            ...EMPTY_VIEW,
            configured: true,
            configError: read.reason,
            updatedAt: stamp,
        }
    }
    const stored = read.stored
    return {
        configured: true,
        enabled: stored.enabled,
        name: stored.name,
        url: stored.url,
        allowInsecure: stored.allowInsecure,
        concurrency: stored.concurrency,
        fallbackPolicy: stored.fallbackPolicy,
        label: stored.label,
        hasCaCertificate: stored.caCertificate !== null,
        hasClientCertificate: stored.clientCertificate !== null,
        hasClientKey: stored.clientKey !== null,
        // The stored shape is valid, but business validation may still reject
        // the URL (a value written by an older version, for instance).
        configError: parseBuildServerUrl(stored.url, stored.allowInsecure)
            .problem,
        updatedAt: stamp,
    }
}

const triState = <T>(
    next: T | null | undefined,
    previous: T | null
): T | null => (next === undefined ? previous : (next ?? null))

/**
 * Merge an update over the stored document.
 *
 * The non-secret fields are a REPLACE (the console sends the whole form), while
 * the TLS fields are a three-state patch: omitted keeps, `null` clears, a string
 * replaces. The final full-schema parse is what enforces the certificate/key
 * pair across the merged result, not just the body.
 */
export function mergeBuildServerUpdate(
    current: BuildServerConfig | null,
    update: BuildServerUpdate
): BuildServerConfig {
    const allowInsecure = update.allowInsecure ?? false
    const base =
        current ??
        buildServerConfigSchema.parse({
            name: update.name,
            url: update.url,
            allowInsecure,
        })
    const url = normalizeBuildServerUrl(update.url, allowInsecure)
    const label = update.label?.trim() ?? ''
    return buildServerConfigSchema.parse({
        enabled: update.enabled ?? false,
        name: update.name,
        url: url ?? update.url,
        allowInsecure,
        concurrency: update.concurrency ?? 1,
        fallbackPolicy: update.fallbackPolicy ?? 'fail',
        label: label === '' ? null : label,
        caCertificate: triState(update.caCertificate, base.caCertificate),
        clientCertificate: triState(
            update.clientCertificate,
            base.clientCertificate
        ),
        clientKey: triState(update.clientKey, base.clientKey),
    })
}

/** A single sentence for the operator; Zod's issue list is too detailed for a toast. */
export function buildServerProblem(error: unknown): string {
    if (error instanceof z.ZodError) {
        return error.issues
            .map((issue) =>
                issue.path.length > 0
                    ? `${issue.path.join('.')}: ${issue.message}`
                    : issue.message
            )
            .join('; ')
    }
    if (error instanceof Error) return error.message
    return String(error)
}
