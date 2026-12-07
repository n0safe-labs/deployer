import type {
    BuildServerConfigView,
    BuildServerFallbackPolicy,
    BuildServerStatus,
    BuildServerTestResult,
    BuildServerUpdate,
} from '@deployer/bff-contracts'
import {
    normalizeBuildServerUrl,
    parseBuildServerUrl,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The build-server screen's vocabulary and the pure conversions between its
 * form and the document the runtime stores.
 *
 * The read model carries `has*` booleans instead of certificate material, so
 * the form treats an empty secret field as "keep the saved value". Pasting a
 * certificate replaces it; the explicit clear switch sends `null` for all three.
 */

export interface BuildServerDraft {
    enabled: boolean
    name: string
    url: string
    allowInsecure: boolean
    concurrency: string
    fallbackPolicy: BuildServerFallbackPolicy
    label: string
    caCertificate: string
    clientCertificate: string
    clientKey: string
    /** Remove the saved TLS material instead of keeping it. */
    clearTlsMaterial: boolean
    /** The saved flags, used for hints and pair validation. */
    hasCaCertificate: boolean
    hasClientCertificate: boolean
    hasClientKey: boolean
}

export function buildServerDraft(
    view: BuildServerConfigView
): BuildServerDraft {
    return {
        enabled: view.enabled,
        name: view.name,
        url: view.url,
        allowInsecure: view.allowInsecure,
        concurrency: String(view.concurrency),
        fallbackPolicy: view.fallbackPolicy,
        label: view.label ?? '',
        caCertificate: '',
        clientCertificate: '',
        clientKey: '',
        clearTlsMaterial: false,
        hasCaCertificate: view.hasCaCertificate,
        hasClientCertificate: view.hasClientCertificate,
        hasClientKey: view.hasClientKey,
    }
}

const MAX_NAME_CHARS = 120
const MAX_LABEL_CHARS = 120

export type BuildServerDraftErrors = Partial<
    Record<
        | 'name'
        | 'url'
        | 'concurrency'
        | 'label'
        | 'clientCertificate'
        | 'clientKey',
        string
    >
>

export function buildServerDraftErrors(
    draft: BuildServerDraft
): BuildServerDraftErrors {
    const errors: BuildServerDraftErrors = {}
    if (draft.name.trim() === '') {
        errors.name = 'Enter a name for this build server.'
    } else if (draft.name.trim().length > MAX_NAME_CHARS) {
        errors.name = `Use at most ${String(MAX_NAME_CHARS)} characters.`
    }
    const urlProblem = parseBuildServerUrl(
        draft.url,
        draft.allowInsecure
    ).problem
    if (urlProblem !== null) errors.url = urlProblem
    if (draft.label.trim().length > MAX_LABEL_CHARS) {
        errors.label = `Use at most ${String(MAX_LABEL_CHARS)} characters.`
    }
    if (!/^\d+$/.test(draft.concurrency.trim())) {
        errors.concurrency = 'Enter a whole number from 1 to 10.'
    } else {
        const value = Number(draft.concurrency)
        if (value < 1 || value > 10) {
            errors.concurrency = 'Enter a whole number from 1 to 10.'
        }
    }
    if (!draft.clearTlsMaterial) {
        const hasCertificate =
            draft.clientCertificate.trim() !== '' || draft.hasClientCertificate
        const hasKey = draft.clientKey.trim() !== '' || draft.hasClientKey
        if (hasCertificate !== hasKey) {
            errors[hasCertificate ? 'clientKey' : 'clientCertificate'] =
                'A client certificate and its private key must be configured together.'
        }
    }
    return errors
}

const secretOf = (value: string): string | undefined => {
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

/** The write body; `null` means a draft with errors and must not be sent. */
export function buildServerUpdateFromDraft(
    draft: BuildServerDraft
): BuildServerUpdate | null {
    if (Object.keys(buildServerDraftErrors(draft)).length > 0) return null
    const url =
        normalizeBuildServerUrl(draft.url, draft.allowInsecure) ??
        draft.url.trim()
    const label = draft.label.trim()
    return {
        enabled: draft.enabled,
        name: draft.name.trim(),
        url,
        allowInsecure: draft.allowInsecure,
        concurrency: Number(draft.concurrency),
        fallbackPolicy: draft.fallbackPolicy,
        label: label === '' ? null : label,
        // Omitted keeps the stored secret; null clears it; a string replaces it.
        ...(draft.clearTlsMaterial
            ? {
                  caCertificate: null,
                  clientCertificate: null,
                  clientKey: null,
              }
            : {
                  ...(secretOf(draft.caCertificate) === undefined
                      ? {}
                      : { caCertificate: secretOf(draft.caCertificate) }),
                  ...(secretOf(draft.clientCertificate) === undefined
                      ? {}
                      : {
                            clientCertificate: secretOf(
                                draft.clientCertificate
                            ),
                        }),
                  ...(secretOf(draft.clientKey) === undefined
                      ? {}
                      : { clientKey: secretOf(draft.clientKey) }),
              }),
    }
}

export function buildServerStatusTone(status: BuildServerStatus): Tone {
    if (status.lastError !== null) return 'fault'
    if (!status.configured) return 'idle'
    if (!status.enabled) return 'idle'
    return status.reachable ? 'live' : 'fault'
}

/** A toast sentence for a completed `GET /info`, never a secret. */
export function buildServerTestSummary(result: BuildServerTestResult): string {
    if (!result.reachable) {
        return `Connection failed: ${result.error ?? 'the daemon did not answer'}`
    }
    const version = result.serverVersion ?? 'unknown version'
    const platform =
        result.os !== null && result.arch !== null
            ? ` (${result.os}/${result.arch})`
            : ''
    return `Connected to Docker ${version}${platform}`
}

export function buildServerStatusWord(status: BuildServerStatus): string {
    if (status.lastError !== null) return 'Error'
    if (!status.configured) return 'Not configured'
    if (!status.enabled) return 'Disabled'
    return status.reachable ? 'Reachable' : 'Unreachable'
}

export function buildServerCapacityLabel(status: BuildServerStatus): string {
    if (!status.configured) return 'Not configured'
    return `${String(status.capacity.inUse)} of ${String(status.capacity.concurrency)} slot${status.capacity.concurrency === 1 ? '' : 's'} in use`
}

export function buildServerFallbackLabel(
    policy: BuildServerFallbackPolicy
): string {
    return policy === 'local'
        ? 'Build locally on the deploy node'
        : 'Fail the build'
}

/**
 * A remote build's image must be pullable by the deploy node. This runs the
 * same refusal the runtime makes, so the warning is not merely decorative.
 */
export function buildServerRegistryWarning(
    status: BuildServerStatus
): string | null {
    if (status.registryConfigured) return null
    return status.enabled
        ? 'No image registry is configured. The remote build server will REFUSE builds until DEPLOYER_REGISTRY is set and a matching registry credential exists; without the push the deploy node cannot pull the image.'
        : 'No image registry is configured. Before a remote build can run, set DEPLOYER_REGISTRY and add a matching registry credential; a built image that is not pushed cannot be pulled by the deploy node.'
}

export function buildServerInsecureWarning(
    draft: BuildServerDraft
): string | null {
    if (!draft.allowInsecure) return null
    const address = parseBuildServerUrl(draft.url, true).address
    // The opt-in may be on while the saved URL is already HTTPS. That is not
    // plaintext, so it does not get an insecure warning.
    if (address !== null && address.protocol !== 'http') return null
    return 'Plain HTTP is enabled. Anyone who can reach this daemon can build images on it; use TLS with a client certificate except on a fully trusted private network.'
}
