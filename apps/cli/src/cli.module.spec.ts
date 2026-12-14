import 'reflect-metadata'

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it } from 'vitest'

import { assertRequirementsMet } from '@deployer/nest-effect'
import { assertEveryProviderResolves } from '@deployer/nest-effect/testing'

import { cliModule } from './cli.module'
import { resolveDeployerConfig } from './runtime/config/config'

describe('cli DI graph', () => {
    let directory: string | undefined

    afterEach(async () => {
        if (directory !== undefined) {
            await rm(directory, { recursive: true, force: true })
        }
        directory = undefined
    })

    it('constructs every provider in the CLI root', async () => {
        directory = await mkdtemp(join(tmpdir(), 'deployer-cli-di-'))
        const config = resolveDeployerConfig({
            env: {
                ...process.env,
                XDG_CONFIG_HOME: directory,
                DEPLOYER_STATE_DIR: directory,
                DEPLOYER_ENV: 'local',
                DEPLOYER_API_URL: 'http://127.0.0.1:3007',
                NODE_LOCAL_DB_PATH: join(directory, 'local.db'),
            },
        })

        const root = assertRequirementsMet(cliModule(config))
        const module = await Test.createTestingModule({
            imports: [root],
        }).compile()

        try {
            expect(assertEveryProviderResolves(module)).toEqual([])
        } finally {
            await module.close()
        }
    })
})
