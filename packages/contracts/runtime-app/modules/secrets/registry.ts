/** H03 registry additions for app secret write/bind/revoke. */
export const SECRETS_H03_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'secrets.write',
        method: 'POST',
        path: '/v1/secrets/write',
        action: 'secrets.write',
        feature: 'secrets',
        scope: 'secrets.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'secrets.bind',
        method: 'POST',
        path: '/v1/secrets/bind',
        action: 'secrets.bind',
        feature: 'secrets',
        scope: 'secrets.write',
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'secrets.revoke',
        method: 'POST',
        path: '/v1/secrets/revoke',
        action: 'secrets.revoke',
        feature: 'secrets',
        scope: 'secrets.write',
        servedBy: 'runtime',
        mutation: true,
    },
] as const
