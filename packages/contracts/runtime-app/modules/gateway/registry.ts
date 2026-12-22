/** Feature and scope vocabulary owned by H04 remote runtime gateway auth. */
export const GATEWAY_FEATURE = 'gateway' as const
export const GATEWAY_EXCHANGE_SCOPE = 'gateway.exchange' as const
export const GATEWAY_READ_SCOPE = 'gateway.read' as const
export const GATEWAY_REVOKE_SCOPE = 'gateway.revoke' as const
export const GATEWAY_FEATURE_SCOPES = {
    [GATEWAY_FEATURE]: [
        GATEWAY_EXCHANGE_SCOPE,
        GATEWAY_READ_SCOPE,
        GATEWAY_REVOKE_SCOPE,
    ],
} as const

/** Registry additions H04 contributes to the shared runtime protocol. */
export const GATEWAY_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'gateway.tokenExchange',
        method: 'POST',
        path: '/v1/gateway/token',
        action: 'gateway.tokenExchange',
        feature: GATEWAY_FEATURE,
        scope: GATEWAY_EXCHANGE_SCOPE,
        servedBy: 'agent',
        mutation: true,
    },
    {
        id: 'gateway.session',
        method: 'GET',
        path: '/v1/gateway/session',
        action: 'gateway.session',
        feature: GATEWAY_FEATURE,
        scope: GATEWAY_READ_SCOPE,
        servedBy: 'agent',
    },
    {
        id: 'gateway.revoke',
        method: 'POST',
        path: '/v1/gateway/revoke',
        action: 'gateway.revoke',
        feature: GATEWAY_FEATURE,
        scope: GATEWAY_REVOKE_SCOPE,
        servedBy: 'agent',
        mutation: true,
    },
] as const
