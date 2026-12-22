/** Registry additions H05 contributes to the shared runtime protocol. */
export const LOGS_H05_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'logs.tail',
        method: 'GET',
        path: '/v1/logs/tail',
        action: 'logs.tail',
        feature: 'logs',
        scope: 'logs.read',
        servedBy: 'agent',
        stream: true,
    },
] as const

export type LogsH05ProcedureRegistryAddition =
    (typeof LOGS_H05_PROCEDURE_REGISTRY_ADDITIONS)[number]
