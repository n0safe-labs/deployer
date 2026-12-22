/** Feature and scope vocabulary owned by H04 app webhooks. */
export const WEBHOOKS_FEATURE = 'webhooks' as const
export const WEBHOOKS_READ_SCOPE = 'webhooks.read' as const
export const WEBHOOKS_MANAGE_SCOPE = 'webhooks.manage' as const
export const WEBHOOKS_FEATURE_SCOPES = {
    [WEBHOOKS_FEATURE]: [WEBHOOKS_READ_SCOPE, WEBHOOKS_MANAGE_SCOPE],
} as const

/** Registry additions H04 contributes to the shared runtime protocol. */
export const WEBHOOKS_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'webhooks.inbound.list',
        method: 'GET',
        path: '/v1/webhooks/inbound',
        action: 'webhooks.inbound.list',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'webhooks.inbound.create',
        method: 'POST',
        path: '/v1/webhooks/inbound',
        action: 'webhooks.inbound.create',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'webhooks.inbound.rotateSecret',
        method: 'POST',
        path: '/v1/webhooks/inbound/{endpointId}/rotate-secret',
        action: 'webhooks.inbound.rotateSecret',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'webhooks.inbound.delete',
        method: 'DELETE',
        path: '/v1/webhooks/inbound/{endpointId}',
        action: 'webhooks.inbound.delete',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'webhooks.inbound.deliveries',
        method: 'GET',
        path: '/v1/webhooks/inbound/deliveries',
        action: 'webhooks.inbound.deliveries',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'webhooks.outbound.list',
        method: 'GET',
        path: '/v1/webhooks/outbound',
        action: 'webhooks.outbound.list',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'webhooks.outbound.create',
        method: 'POST',
        path: '/v1/webhooks/outbound',
        action: 'webhooks.outbound.create',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'webhooks.outbound.delete',
        method: 'DELETE',
        path: '/v1/webhooks/outbound/{subscriptionId}',
        action: 'webhooks.outbound.delete',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'webhooks.outbound.deliveries',
        method: 'GET',
        path: '/v1/webhooks/outbound/deliveries',
        action: 'webhooks.outbound.deliveries',
        feature: WEBHOOKS_FEATURE,
        scope: WEBHOOKS_READ_SCOPE,
        servedBy: 'runtime',
    },
] as const
