import { Effect } from 'effect'

import type { PlatformConfigStoreShape } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'

import { callOrchestratorPlatform } from '../../platform-audit/repositories/platform-internal.client'

const toDate = (value: Date | string): Date =>
    value instanceof Date ? value : new Date(value)

/**
 * DB-free config store for the BFF: platform settings live on the orchestrator
 * platform host, reached through its signed internal contract.
 */
export const remotePlatformConfigStore: PlatformConfigStoreShape = {
    getConfig: (key) =>
        callOrchestratorPlatform((client) => client.getConfig({ key })).pipe(
            Effect.map((row) =>
                row === null
                    ? null
                    : {
                          value: row.value,
                          updatedAt: toDate(row.updatedAt),
                          updatedBy: row.updatedBy ?? null,
                      }
            )
        ),
    upsertConfig: (input) =>
        callOrchestratorPlatform((client) =>
            client.upsertConfig({
                key: input.key,
                value: input.value,
                ...(input.description === undefined
                    ? {}
                    : { description: input.description }),
                ...(input.updatedBy === undefined
                    ? {}
                    : { updatedBy: input.updatedBy }),
            })
        ).pipe(Effect.map((row) => ({ updatedAt: toDate(row.updatedAt) }))),
    deleteConfig: (key) =>
        callOrchestratorPlatform((client) => client.deleteConfig({ key })).pipe(
            Effect.map((row) => ({ value: row.value ?? null }))
        ),
}
