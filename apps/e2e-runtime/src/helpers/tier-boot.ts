#!/usr/bin/env bun
/* eslint-disable turbo/no-undeclared-env-vars -- this helper reads the runtime paths passed by its parent spec */
import 'reflect-metadata'

import { existsSync } from 'node:fs'

import { Test, type TestingModule } from '@nestjs/testing'
import { Effect } from 'effect'

import { EffectRuntimeModule } from '@deployer/nest-effect'

import {
    PlatformSecret,
    type PlatformSecretShape,
} from '../../../api/shared/src/core/modules/auth/orpc/secrets'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from '../../../api/shared/src/core/modules/node-state/node-config.snapshot'
import { NodeStateModule } from '../../../api/shared/src/core/modules/node-state/node-state.module'

/**
 * Boot the tier's real projection consumer in its own process.
 *
 * The agent and this consumer must not share a module graph: the child's env
 * is set before ConfigModule reads it, and `module.close()` proves the clean
 * shutdown path instead of leaving a Nest graph behind in the vitest worker.
 *
 * The marker intentionally prints the secret ring so the host spec can compare
 * it with the projection and the vended tokens. This is a test helper only.
 */
type BootResult = {
    readonly currentSecret: string | null
    readonly accepted: readonly string[]
    readonly generation: number
    readonly databaseUrl: string | null
    readonly localDbExists: boolean
}

const boot = async (): Promise<BootResult> => {
    const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [EffectRuntimeModule, NodeStateModule],
    }).compile()

    try {
        await moduleRef.init()

        const secret = moduleRef.get<PlatformSecretShape>(PlatformSecret)
        const snapshot =
            moduleRef.get<NodeConfigSnapshotShape>(NodeConfigSnapshot)

        const currentSecret = await Effect.runPromise(secret.get())
        const accepted = await Effect.runPromise(secret.accepted())
        await Effect.runPromise(snapshot.refresh())
        const row = snapshot.current()
        if (row === null) {
            throw new Error('NodeConfigSnapshot was empty after refresh')
        }

        const localDbPath = process.env.NODE_LOCAL_DB_PATH
        return {
            currentSecret,
            accepted,
            generation: row.platformSecretGeneration,
            databaseUrl: row.databaseUrl,
            localDbExists: localDbPath !== undefined && existsSync(localDbPath),
        }
    } finally {
        await moduleRef.close()
    }
}

try {
    const result = await boot()
    process.stdout.write(
        `E2E_TIER_BOOT_RESULT=${JSON.stringify(result)}\n`,
        () => {
            process.exit(0)
        }
    )
} catch (error) {
    process.stderr.write(
        `E2E tier boot failed: ${
            error instanceof Error ? error.message : String(error)
        }\n`,
        () => {
            process.exit(1)
        }
    )
}
