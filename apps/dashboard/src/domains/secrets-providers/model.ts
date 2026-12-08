import {
    externalSecretReferenceProblem,
    infisicalExternalSecretReference,
    parseSecretsProviderUrl,
    secretsProviderCaProblem,
    secretsProviderKindLabel,
    vaultExternalSecretReference,
    type InfisicalAuthMethod,
    type InfisicalSecretsProviderView,
    type SecretsProviderHealth,
    type SecretsProviderKind,
    type SecretsProviderRotate,
    type SecretsProviderUpdate,
    type SecretsProviderView,
    type VaultAuthMethod,
    type VaultSecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The provider screen's vocabulary and the pure conversions between its form
 * and the document the runtime stores.
 *
 * The read model carries `has*` booleans instead of credentials, so an empty
 * secret field means "keep the saved value"; an explicit clear switch sends
 * `null`. CA material follows the same three-state rule. URL/CA validation is
 * the same function the runtime uses, so the form cannot accept a document the
 * service will refuse.
 */

export interface VaultProviderDraft {
    kind: 'vault'
    enabled: boolean
    name: string
    address: string
    namespace: string
    mount: string
    authMethod: VaultAuthMethod
    roleId: string
    token: string
    roleSecretId: string
    caCertificate: string
    clearToken: boolean
    clearRoleSecretId: boolean
    clearCaCertificate: boolean
    hasToken: boolean
    hasRoleSecretId: boolean
    hasCaCertificate: boolean
}

export interface InfisicalProviderDraft {
    kind: 'infisical'
    enabled: boolean
    name: string
    siteUrl: string
    projectId: string
    environment: string
    authMethod: InfisicalAuthMethod
    clientId: string
    clientSecret: string
    serviceToken: string
    caCertificate: string
    clearClientSecret: boolean
    clearServiceToken: boolean
    clearCaCertificate: boolean
    hasClientSecret: boolean
    hasServiceToken: boolean
    hasCaCertificate: boolean
}

export type ProviderDraft = VaultProviderDraft | InfisicalProviderDraft

export function vaultProviderDraft(
    view: VaultSecretsProviderView
): VaultProviderDraft {
    return {
        kind: 'vault',
        enabled: view.enabled,
        name: view.name,
        address: view.address,
        namespace: view.namespace ?? '',
        mount: view.mount,
        authMethod: view.authMethod,
        roleId: view.roleId ?? '',
        token: '',
        roleSecretId: '',
        caCertificate: '',
        clearToken: false,
        clearRoleSecretId: false,
        clearCaCertificate: false,
        hasToken: view.hasToken,
        hasRoleSecretId: view.hasRoleSecretId,
        hasCaCertificate: view.hasCaCertificate,
    }
}

export function infisicalProviderDraft(
    view: InfisicalSecretsProviderView
): InfisicalProviderDraft {
    return {
        kind: 'infisical',
        enabled: view.enabled,
        name: view.name,
        siteUrl: view.siteUrl,
        projectId: view.projectId,
        environment: view.environment,
        authMethod: view.authMethod,
        clientId: view.clientId ?? '',
        clientSecret: '',
        serviceToken: '',
        caCertificate: '',
        clearClientSecret: false,
        clearServiceToken: false,
        clearCaCertificate: false,
        hasClientSecret: view.hasClientSecret,
        hasServiceToken: view.hasServiceToken,
        hasCaCertificate: view.hasCaCertificate,
    }
}

export function providerDraft(view: SecretsProviderView): ProviderDraft {
    return view.type === 'vault'
        ? vaultProviderDraft(view)
        : infisicalProviderDraft(view)
}

const MAX_NAME_CHARS = 120
const MOUNT = /^[A-Za-z0-9._-]+$/
const IDENTIFIER = /^[A-Za-z0-9._-]+$/

export type ProviderDraftErrors = Partial<
    Record<
        | 'name'
        | 'address'
        | 'siteUrl'
        | 'mount'
        | 'projectId'
        | 'environment'
        | 'token'
        | 'roleId'
        | 'roleSecretId'
        | 'clientId'
        | 'clientSecret'
        | 'serviceToken'
        | 'caCertificate',
        string
    >
>

export function providerDraftErrors(draft: ProviderDraft): ProviderDraftErrors {
    const errors: ProviderDraftErrors = {}
    if (draft.name.trim() === '') {
        errors.name = 'Enter a name for this provider.'
    } else if (draft.name.trim().length > MAX_NAME_CHARS) {
        errors.name = `Use at most ${String(MAX_NAME_CHARS)} characters.`
    }
    if (draft.kind === 'vault') {
        const urlProblem = parseSecretsProviderUrl(
            draft.address,
            'vault'
        ).problem
        if (urlProblem !== null) errors.address = urlProblem
        if (!MOUNT.test(draft.mount.trim())) {
            errors.mount =
                'Use a single path segment: letters, digits, dot, underscore or dash.'
        }
        if (draft.authMethod === 'token') {
            if (
                !draft.clearToken &&
                draft.token.trim() === '' &&
                !draft.hasToken
            ) {
                errors.token = 'Enter the Vault token.'
            }
        } else {
            if (draft.roleId.trim() === '') {
                errors.roleId = 'Enter the AppRole role id.'
            }
            if (
                draft.clearRoleSecretId ||
                (draft.roleSecretId.trim() === '' && !draft.hasRoleSecretId)
            ) {
                errors.roleSecretId = 'Enter the AppRole secret id.'
            }
        }
    } else {
        const urlProblem = parseSecretsProviderUrl(
            draft.siteUrl,
            'infisical'
        ).problem
        if (urlProblem !== null) errors.siteUrl = urlProblem
        if (!IDENTIFIER.test(draft.projectId.trim())) {
            errors.projectId =
                'Use the project id: letters, digits, dot, underscore or dash.'
        }
        if (!IDENTIFIER.test(draft.environment.trim())) {
            errors.environment =
                'Use the environment slug: letters, digits, dot, underscore or dash.'
        }
        if (draft.authMethod === 'universal-auth') {
            if (draft.clientId.trim() === '') {
                errors.clientId = 'Enter the universal-auth client id.'
            }
            if (
                draft.clearClientSecret ||
                (draft.clientSecret.trim() === '' && !draft.hasClientSecret)
            ) {
                errors.clientSecret = 'Enter the universal-auth client secret.'
            }
        } else if (
            draft.clearServiceToken ||
            (draft.serviceToken.trim() === '' && !draft.hasServiceToken)
        ) {
            errors.serviceToken = 'Enter the service token.'
        }
    }
    const caProblem = secretsProviderCaProblem(draft.caCertificate)
    if (caProblem !== null) errors.caCertificate = caProblem
    return errors
}

const secretOf = (value: string): string | undefined => {
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

const triSecret = (value: string, clear: boolean): string | null | undefined =>
    clear ? null : secretOf(value)

const triText = (value: string, clear: boolean): string | null | undefined =>
    clear ? null : value.trim() === '' ? undefined : value.trim()

/** The write body; `null` means a draft with errors and must not be sent. */
export function providerUpdateFromDraft(
    draft: ProviderDraft
): SecretsProviderUpdate | null {
    if (Object.keys(providerDraftErrors(draft)).length > 0) return null
    const name = draft.name.trim()
    if (draft.kind === 'vault') {
        return {
            type: 'vault',
            enabled: draft.enabled,
            name,
            address:
                parseSecretsProviderUrl(draft.address, 'vault').url ??
                draft.address.trim(),
            namespace:
                draft.namespace.trim() === '' ? null : draft.namespace.trim(),
            mount: draft.mount.trim(),
            authMethod: draft.authMethod,
            roleId: draft.authMethod === 'approle' ? draft.roleId.trim() : null,
            ...(triSecret(draft.token, draft.clearToken) === undefined
                ? {}
                : { token: triSecret(draft.token, draft.clearToken) }),
            ...(triSecret(draft.roleSecretId, draft.clearRoleSecretId) ===
            undefined
                ? {}
                : {
                      roleSecretId: triSecret(
                          draft.roleSecretId,
                          draft.clearRoleSecretId
                      ),
                  }),
            ...(triText(draft.caCertificate, draft.clearCaCertificate) ===
            undefined
                ? {}
                : {
                      caCertificate: triText(
                          draft.caCertificate,
                          draft.clearCaCertificate
                      ),
                  }),
        }
    }
    return {
        type: 'infisical',
        enabled: draft.enabled,
        name,
        siteUrl:
            parseSecretsProviderUrl(draft.siteUrl, 'infisical').url ??
            draft.siteUrl.trim(),
        projectId: draft.projectId.trim(),
        environment: draft.environment.trim(),
        authMethod: draft.authMethod,
        clientId:
            draft.authMethod === 'universal-auth'
                ? draft.clientId.trim()
                : null,
        ...(triSecret(draft.clientSecret, draft.clearClientSecret) === undefined
            ? {}
            : {
                  clientSecret: triSecret(
                      draft.clientSecret,
                      draft.clearClientSecret
                  ),
              }),
        ...(triSecret(draft.serviceToken, draft.clearServiceToken) === undefined
            ? {}
            : {
                  serviceToken: triSecret(
                      draft.serviceToken,
                      draft.clearServiceToken
                  ),
              }),
        ...(triText(draft.caCertificate, draft.clearCaCertificate) === undefined
            ? {}
            : {
                  caCertificate: triText(
                      draft.caCertificate,
                      draft.clearCaCertificate
                  ),
              }),
    }
}

/**
 * Credential rotation for the fields the operator typed in this visit. The
 * screen calls this instead of a whole-document save when only the secret
 * material changed.
 */
export function rotationFromDraft(
    draft: ProviderDraft
): SecretsProviderRotate | null {
    if (Object.keys(providerDraftErrors(draft)).length > 0) return null
    if (draft.kind === 'vault') {
        const token = triSecret(draft.token, draft.clearToken)
        const roleSecretId = triSecret(
            draft.roleSecretId,
            draft.clearRoleSecretId
        )
        if (token === undefined && roleSecretId === undefined) return null
        return {
            type: 'vault',
            ...(token === undefined ? {} : { token }),
            ...(roleSecretId === undefined ? {} : { roleSecretId }),
        }
    }
    const clientSecret = triSecret(draft.clientSecret, draft.clearClientSecret)
    const serviceToken = triSecret(draft.serviceToken, draft.clearServiceToken)
    if (clientSecret === undefined && serviceToken === undefined) return null
    return {
        type: 'infisical',
        ...(clientSecret === undefined ? {} : { clientSecret }),
        ...(serviceToken === undefined ? {} : { serviceToken }),
    }
}

export function providerStatusTone(status: SecretsProviderHealth): Tone {
    if (!status.configured) return 'idle'
    if (!status.ok) return 'fault'
    return status.enabled ? 'live' : 'idle'
}

export function providerStatusWord(status: SecretsProviderHealth): string {
    if (!status.configured) return 'Not configured'
    if (!status.ok) return 'Error'
    return status.enabled ? 'Connected' : 'Disabled'
}

export function providerTestSummary(status: SecretsProviderHealth): string {
    return status.message
}

export function providerDeleteConsequence(kind: SecretsProviderKind): string {
    return `The saved ${secretsProviderKindLabel[kind]} configuration and its sealed credentials are removed. Services whose environment or build secrets still reference it are protected: the delete is refused until those references are removed or repointed.`
}

export function providerReferenceExample(
    kind: SecretsProviderKind,
    mount = 'secret'
): string {
    return kind === 'vault'
        ? `vault://${mount}/prod/database#password`
        : 'infisical://prod/database/DATABASE_PASSWORD'
}

export function providerKeyPreviewPathLabel(kind: SecretsProviderKind): string {
    return kind === 'vault'
        ? 'KV path (for example prod/database)'
        : 'Secret path (for example /prod/database)'
}

/** Build the exact reference the Variables editor inserts. */
export function providerReference(
    kind: SecretsProviderKind,
    input: { mount?: string; path: string; key: string }
): string {
    return kind === 'vault'
        ? vaultExternalSecretReference({
              mount: input.mount ?? 'secret',
              path: input.path,
              key: input.key,
          })
        : infisicalExternalSecretReference({
              path: input.path,
              key: input.key,
          })
}

export function providerReferenceProblem(value: string): string | null {
    return externalSecretReferenceProblem(value)
}

export function providerPathProblem(path: string): string | null {
    const trimmed = path.trim()
    if (trimmed === '') return 'Enter a path to preview.'
    if (/(^|\/)\.\.(\/|$)/.test(trimmed)) {
        return 'A path must not contain .. segments.'
    }
    return null
}

export function providerHasSavedSecret(draft: ProviderDraft): boolean {
    if (draft.kind === 'vault') {
        return draft.hasToken || draft.hasRoleSecretId
    }
    return draft.hasClientSecret || draft.hasServiceToken
}

export function providerInsecureWarning(draft: ProviderDraft): string | null {
    const url =
        draft.kind === 'vault'
            ? parseSecretsProviderUrl(draft.address, 'vault').url
            : parseSecretsProviderUrl(draft.siteUrl, 'infisical').url
    if (!url?.startsWith('http://')) return null
    return 'Plain HTTP sends the provider token in clear. Use HTTPS unless this is a fully trusted private network.'
}
