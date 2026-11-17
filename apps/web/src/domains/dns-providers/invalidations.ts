import type { DnsProviderEndpoints } from './endpoints'
import type { ExtractKeys, InvalidationConfig } from '../shared/helpers'

/**
 * The one zone whose record list a record mutation changes. Create, edit and delete all carry
 * `{ params: { providerId, zoneId } }`, so they share this instead of three copies.
 */
function zoneRecordKeys(
    input: unknown,
    keys: ExtractKeys<DnsProviderEndpoints>
) {
    const c = input as {
        params?: { providerId?: string; zoneId?: string }
    }
    const providerId = c.params?.providerId
    const zoneId = c.params?.zoneId
    if (!providerId || !zoneId) return []
    return [
        keys.cloudflareListRecords({
            input: { params: { providerId, zoneId }, query: {} },
        }),
    ]
}

export const dnsProviderInvalidations: InvalidationConfig<DnsProviderEndpoints> =
    {
        list: ({ keys }) => [keys.list()],
        create: ({ keys }) => [keys.list()],
        update: ({ keys }) => [keys.list()],
        delete: ({ keys }) => [keys.list()],
        // A token swap changes only the account's state, which rides on the list.
        replaceToken: ({ keys }) => [keys.list()],
        cloudflareCreateRecord: ({ input, keys }) =>
            zoneRecordKeys(input, keys),
        cloudflareUpdateRecord: ({ input, keys }) =>
            zoneRecordKeys(input, keys),
        cloudflareDeleteRecord: ({ input, keys }) =>
            zoneRecordKeys(input, keys),
        // Tunnel mutations refresh the tunnel list + per-tunnel detail.
        cloudflareCreateTunnel: ({ input, keys }) => {
            const c = input as { params?: { providerId?: string } }
            const providerId = c.params?.providerId
            if (!providerId) return []
            return [
                keys.cloudflareListTunnels({
                    input: { params: { providerId } },
                }),
            ]
        },
        cloudflareDeleteTunnel: ({ input, keys }) => {
            const c = input as { params?: { providerId?: string } }
            const providerId = c.params?.providerId
            if (!providerId) return []
            return [
                keys.cloudflareListTunnels({
                    input: { params: { providerId } },
                }),
            ]
        },
    }
