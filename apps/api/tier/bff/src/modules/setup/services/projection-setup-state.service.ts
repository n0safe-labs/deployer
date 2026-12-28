import { Effect } from 'effect'

import type { NodeConfigRow } from '@deployer/node-state'
import type { NodeSecretsProjectionReader } from '@deployer/shared/core/modules/node-state/node-secrets-projection'
import { assertDatabaseProbeAllowed as assertProbeAllowed } from '@deployer/shared/core/modules/setup/database-probe-policy'
import type { DatabaseProbeRefused } from '@deployer/shared/core/modules/setup/setup.errors'
import {
    SetupAlreadyComplete,
    SetupInitializationFailed,
} from '@deployer/shared/core/modules/setup/setup.errors'

import type { ProjectionSetupStateShape } from '../setup.ports'

const isSetupComplete = (
    row: NodeConfigRow | null
): row is NodeConfigRow & { configuredAt: string } =>
    Boolean(row?.configuredAt && row.databaseUrl?.trim())

/**
 * DB-free setup state for the BFF: reads the agent's node-secrets projection
 * instead of opening SQLite or Postgres. Setup writes belong to the orchestrator.
 */
export class ProjectionSetupState implements ProjectionSetupStateShape {
    constructor(private readonly reader: NodeSecretsProjectionReader) {}

    private readConfig(): Effect.Effect<
        NodeConfigRow | null,
        SetupInitializationFailed
    > {
        return this.reader.read().pipe(
            Effect.map((result) =>
                result.kind === 'found' ? result.row : null
            ),
            Effect.mapError(
                (error) =>
                    new SetupInitializationFailed({
                        reason: `Node config projection is unreadable (${error.reason})`,
                    })
            )
        )
    }

    assertSetupMutable(): ReturnType<
        ProjectionSetupStateShape['assertSetupMutable']
    > {
        return this.readConfig().pipe(
            Effect.flatMap((row) =>
                isSetupComplete(row)
                    ? Effect.fail(new SetupAlreadyComplete({}))
                    : Effect.void
            )
        )
    }

    assertDatabaseProbeAllowed(
        databaseUrl: string
    ): Effect.Effect<void, DatabaseProbeRefused | SetupInitializationFailed> {
        return this.readConfig().pipe(
            Effect.flatMap((row) => {
                const stored = row?.databaseUrl?.trim()
                return assertProbeAllowed(
                    databaseUrl,
                    stored === undefined || stored === '' ? null : stored
                )
            })
        )
    }
}
