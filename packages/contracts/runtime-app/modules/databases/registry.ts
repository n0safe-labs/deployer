/** Feature and scope additions H03 contributes to the shared runtime protocol. */
export const DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'databases.credentials.list',
        method: 'GET',
        path: '/v1/databases/credentials',
        action: 'databases.credentials.list',
        feature: 'database',
        scope: 'database.read',
        servedBy: 'runtime',
    },
    {
        id: 'databases.credentials.lease',
        method: 'POST',
        path: '/v1/databases/credentials/lease',
        action: 'databases.credentials.lease',
        feature: 'database',
        scope: 'database.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'databases.credentials.redeem',
        method: 'POST',
        path: '/v1/databases/credentials/redeem',
        action: 'databases.credentials.redeem',
        feature: 'database',
        scope: 'database.read',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'databases.credentials.revoke',
        method: 'POST',
        path: '/v1/databases/credentials/revoke',
        action: 'databases.credentials.revoke',
        feature: 'database',
        scope: 'database.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'databases.connectionDelivery',
        method: 'GET',
        path: '/v1/databases/connection-delivery',
        action: 'databases.connectionDelivery',
        feature: 'database',
        scope: 'database.read',
        servedBy: 'runtime',
    },
] as const

export type DatabaseCredentialProcedureRegistryAddition =
    (typeof DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS)[number]
