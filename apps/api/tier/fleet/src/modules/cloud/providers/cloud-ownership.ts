import { createHash } from 'node:crypto'

import type { CloudProviderServer } from './cloud-provider.types'

/** The label/tag every platform-created machine carries. */
export const CLOUD_MANAGED_LABEL = 'deployer-managed'

/** The provider label/tag an operator writes to prove ownership before adoption. */
export const CLOUD_ADOPT_PROOF_LABEL = 'deployer-adopt-proof'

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

/**
 * The adoption proof an operator wrote onto the provider's labels/tags, or null.
 *
 * Hetzner labels have a value: `deployer-adopt-proof: <proof>`. DigitalOcean tags have no
 * value, so the proof is encoded in the tag name read back as `{ [tag]: 'true' }`:
 * `deployer-adopt-proof:<proof>`. Anything else is not a proof.
 */
export function providerAdoptionProofOf(
    server: CloudProviderServer
): string | null {
    const direct = server.ownership[CLOUD_ADOPT_PROOF_LABEL]
    if (typeof direct === 'string' && direct.trim() !== '') {
        return direct.trim()
    }
    const prefix = `${CLOUD_ADOPT_PROOF_LABEL}:`
    for (const [key, value] of Object.entries(server.ownership)) {
        if (key.startsWith(prefix) && value === 'true') {
            const proof = key.slice(prefix.length).trim()
            if (proof !== '') return proof
        }
    }
    return null
}

/** Hash the stored proof so the raw nonce is never kept in the database. */
export function adoptionProofHash(proof: string): string {
    return createHash('sha256').update(proof).digest('hex')
}

/** Whether the provider-reported machine carries the exact proof the operator supplied. */
export function hasAdoptionProof(
    server: CloudProviderServer,
    proof: string
): boolean {
    const reported = providerAdoptionProofOf(server)
    return reported !== null && reported === proof
}

/** Whether a remote machine still matches the proof hash persisted when it was adopted. */
export function hasStoredAdoptionProof(
    server: CloudProviderServer,
    storedHash: string | null | undefined
): boolean {
    if (storedHash === null || storedHash === undefined || storedHash === '')
        return false
    const reported = providerAdoptionProofOf(server)
    return reported !== null && adoptionProofHash(reported) === storedHash
}
