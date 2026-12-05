import type { CloudProviderServer } from './cloud-provider.types'

/** The label/tag every platform-created machine carries. */
export const CLOUD_MANAGED_LABEL = 'deployer-managed'

/** The label/tag that names the local `cloud_servers` row that owns a machine. */
export function cloudServerLabel(serverId: string): string {
    return `deployer-server-${serverId}`
}

/** The label/tag that names the account that created a machine. */
export function cloudAccountLabel(accountId: string): string {
    return `deployer-account-${accountId}`
}

/**
 * The ownership labels/tags a create call sends.
 *
 * The platform's three labels are written LAST, so an operator's extra label can never
 * overwrite `deployer-managed` or point the machine at another local row.
 */
export function platformLabels(input: {
    readonly serverId: string
    readonly accountId: string
    readonly extra?: Readonly<Record<string, string>> | undefined
}): Record<string, string> {
    return {
        ...(input.extra ?? {}),
        [CLOUD_MANAGED_LABEL]: 'true',
        [cloudServerLabel(input.serverId)]: 'true',
        [cloudAccountLabel(input.accountId)]: 'true',
    }
}

/**
 * Whether a provider-reported machine is the one this local row created.
 *
 * Both the managed marker and the exact server id are required. A machine a human made in the
 * provider console — even one carrying a copied `deployer-managed` tag — is never claimed.
 */
export function isOwnedByPlatform(
    server: CloudProviderServer,
    localServerId: string
): boolean {
    return (
        server.ownership[CLOUD_MANAGED_LABEL] === 'true' &&
        server.ownership[cloudServerLabel(localServerId)] === 'true'
    )
}
