import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DbShape } from '@deployer/effect-infra'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import { RegistryCredentials } from './registry-credentials.service'

type Row = {
    host: string
    username: string
    password: string
    isActive: boolean
}

const row = (overrides: Partial<Row> = {}): Row => ({
    host: 'ghcr.io',
    username: 'robot',
    password: 's3cret',
    isActive: true,
    ...overrides,
})

const service = (rows: Row[]) =>
    new RegistryCredentials.live(
        {} as never,
        { use: () => Effect.succeed(rows) } as unknown as DbShape<GlobalDatabase>
    )

describe('RegistryCredentials', () => {
    it('resolves the stored credential for an image host', async () => {
        await expect(
            Effect.runPromise(
                service([row()]).authForImage('ghcr.io/acme/app:1')
            )
        ).resolves.toEqual({
            username: 'robot',
            password: 's3cret',
            serveraddress: 'ghcr.io',
        })
    })

    it('fails instead of pulling anonymously when the credential is disabled', async () => {
        const exit = await Effect.runPromiseExit(
            service([row({ isActive: false })]).authForImage(
                'ghcr.io/acme/app:1'
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        const reason = String(exit)
        expect(reason).toContain('disabled')
        expect(reason).not.toContain('s3cret')
    })

    it('leaves a public image anonymous', async () => {
        await expect(
            Effect.runPromise(service([]).authForImage('nginx:alpine'))
        ).resolves.toBeNull()
    })

    it('fails for the platform registry itself when no credential is stored', async () => {
        vi.stubEnv('DEPLOYER_REGISTRY', 'ghcr.io/acme')
        try {
            const exit = await Effect.runPromiseExit(
                service([]).authForImage('ghcr.io/acme/app@sha256:abc')
            )
            expect(Exit.isFailure(exit)).toBe(true)
            expect(String(exit)).toContain('No registry credential')
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('lists only usable credentials', async () => {
        await expect(
            Effect.runPromise(
                service([
                    row(),
                    row({ host: 'off.example', isActive: false }),
                    row({ host: 'blank.example', password: '' }),
                ]).list()
            )
        ).resolves.toEqual([
            { host: 'ghcr.io', username: 'robot', password: 's3cret' },
        ])
    })
})
