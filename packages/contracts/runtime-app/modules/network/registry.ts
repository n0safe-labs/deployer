/** Feature and scope vocabulary owned by H04 app edge/network. */
export const NETWORK_FEATURE = 'network' as const
export const NETWORK_READ_SCOPE = 'network.read' as const
export const NETWORK_MANAGE_SCOPE = 'network.manage' as const
export const NETWORK_FEATURE_SCOPES = {
    [NETWORK_FEATURE]: [NETWORK_READ_SCOPE, NETWORK_MANAGE_SCOPE],
} as const

/** Registry additions H04 contributes to the shared runtime protocol. */
export const NETWORK_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'network.urls.list',
        method: 'GET',
        path: '/v1/network/urls',
        action: 'network.urls.list',
        feature: NETWORK_FEATURE,
        scope: NETWORK_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'network.hostnames.add',
        method: 'POST',
        path: '/v1/network/hostnames',
        action: 'network.hostnames.add',
        feature: NETWORK_FEATURE,
        scope: NETWORK_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'network.hostnames.verify',
        method: 'POST',
        path: '/v1/network/hostnames/{requestId}/verify',
        action: 'network.hostnames.verify',
        feature: NETWORK_FEATURE,
        scope: NETWORK_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'network.hostnames.remove',
        method: 'DELETE',
        path: '/v1/network/hostnames/{requestId}',
        action: 'network.hostnames.remove',
        feature: NETWORK_FEATURE,
        scope: NETWORK_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'network.ports.list',
        method: 'GET',
        path: '/v1/network/ports',
        action: 'network.ports.list',
        feature: NETWORK_FEATURE,
        scope: NETWORK_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'network.ports.allocate',
        method: 'POST',
        path: '/v1/network/ports',
        action: 'network.ports.allocate',
        feature: NETWORK_FEATURE,
        scope: NETWORK_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'network.ports.expose',
        method: 'POST',
        path: '/v1/network/ports/{publicationId}/expose',
        action: 'network.ports.expose',
        feature: NETWORK_FEATURE,
        scope: NETWORK_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'network.ports.release',
        method: 'POST',
        path: '/v1/network/ports/{publicationId}/release',
        action: 'network.ports.release',
        feature: NETWORK_FEATURE,
        scope: NETWORK_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const
