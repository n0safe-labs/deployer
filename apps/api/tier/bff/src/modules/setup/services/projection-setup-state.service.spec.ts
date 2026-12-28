import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { NodeSecretsProjectionReader } from '@deployer/shared/core/modules/node-state/node-secrets-projection'
import {
    DatabaseProbeRefused,
    SetupAlreadyComplete,
} from '@deployer/shared/core/modules/setup/setup.errors'

import { ProjectionSetupState } from './projection-setup-state.service'

function makeState(row: unknown | null) {
    const read = vi.fn(() =>
        Effect.succeed(
            row === null ? { kind: 'missing' } : { kind: 'found', row }
        )
    )
    const state = new ProjectionSetupState({
        read,
    } as unknown as NodeSecretsProjectionReader)
    return { state, read }
}

describe('ProjectionSetupState', () => {
    it('accepts mutations until the projected node config is complete', async () => {
        const incomplete = makeState({ configuredAt: null, databaseUrl: null })
        await expect(
            Effect.runPromise(incomplete.state.assertSetupMutable())
        ).resolves.toBeUndefined()

        const complete = makeState({
            configuredAt: '2026-12-22T00:00:00.000Z',
            databaseUrl: 'postgres://db.example.com/app',
        })
        const failure = await Effect.runPromise(
            Effect.flip(complete.state.assertSetupMutable())
        )
        expect(failure).toBeInstanceOf(SetupAlreadyComplete)
    })

    it('enforces the SSRF policy and allows the platform database host', async () => {
        const state = makeState({
            configuredAt: null,
            databaseUrl: 'postgres://platform:5432/platform',
        })

        const refused = await Effect.runPromise(
            Effect.flip(
                state.state.assertDatabaseProbeAllowed(
                    'postgres://user:pass@127.0.0.1:5432/app'
                )
            )
        )
        expect(refused).toBeInstanceOf(DatabaseProbeRefused)

        await expect(
            Effect.runPromise(
                state.state.assertDatabaseProbeAllowed(
                    'postgres://platform:5432/platform'
                )
            )
        ).resolves.toBeUndefined()
    })
})
