import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { provideTo } from './testing'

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

/**
 * The service yields the database TAGS (`RuntimeDb` + `RuntimeDatabasePort`) inside its methods, so
 * the spec provides them instead of constructor arguments. The handle answers the exact query the
 * service runs — `db.select().from(registries)` — with the fixture rows.
 */
const service = (rows: Row[]) =>
    provideTo(new RegistryCredentials.live(), (effect) =>
        effect.pipe(
            Effect.provideService(RuntimeDb, {
                use: (query: (db: unknown) => Promise<unknown>) =>
                    Effect.promise(() =>
                        query({
                            select: () => ({
                                from: () => Promise.resolve(rows),
                            }),
                        })
                    ),
            } as never),
            // The handle above never reaches the pool, so the port is only here to satisfy the
            // requirement channel the service declares.
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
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
