import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

import {
    RegistriesStore,
    type RegistriesStoreShape,
} from '../repositories/registries.repository'

import { normalizeRegistryHost, RegistriesService } from './registries.service'

type Row = {
    id: string
    name: string
    host: string
    username: string
    password: string
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}

const row = (overrides: Partial<Row> = {}): Row => ({
    id: 'r1',
    name: 'GHCR',
    host: 'ghcr.io',
    username: 'robot',
    password: 's3cret',
    isActive: true,
    createdAt: new Date('2026-11-18T00:00:00Z'),
    updatedAt: new Date('2026-11-18T00:00:00Z'),
    ...overrides,
})

function store(overrides: Partial<RegistriesStoreShape> = {}) {
    const rows = new Map<string, Row>([['r1', row()]])
    return {
        findById: (id: string) => Effect.succeed(rows.get(id) ?? null),
        findByHost: (host: string) =>
            Effect.succeed(
                [...rows.values()].find((entry) => entry.host === host) ?? null
            ),
        list: () => Effect.succeed([...rows.values()]),
        create: (values: Parameters<RegistriesStoreShape['create']>[0]) => {
            const created = row({
                ...values,
                id: `r${String(rows.size + 1)}`,
                isActive: values.isActive ?? true,
                createdAt: new Date(),
                updatedAt: new Date(),
            })
            rows.set(created.id, created)
            return Effect.succeed(created)
        },
        updateById: (
            id: string,
            values: Parameters<RegistriesStoreShape['updateById']>[1]
        ) => {
            const current = rows.get(id)
            if (current === undefined) return Effect.succeed(null)
            const next = { ...current, ...values }
            rows.set(id, next)
            return Effect.succeed(next)
        },
        deleteById: (id: string) => Effect.succeed(rows.delete(id) ? 1 : 0),
        ...overrides,
    } satisfies RegistriesStoreShape
}

const run = <A, E>(
    effect: Effect.Effect<A, E, RegistriesStore | FleetDb | DatabasePort>,
    implementation: RegistriesStoreShape
): Promise<A> =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(RegistriesStore, implementation),
            // The fake store never touches the database; these only discharge the type.
            Effect.provideService(FleetDb, {} as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    )

describe('normalizeRegistryHost', () => {
    it('lower-cases and strips scheme + trailing slash', () => {
        expect(normalizeRegistryHost(' https://GHCR.io/ ')).toBe('ghcr.io')
    })
})

describe('RegistriesService', () => {
    const service = new RegistriesService.live()

    it('maps rows to a view without the credential', async () => {
        const [view] = await run(service.list(), store())
        expect(view).toEqual({
            id: 'r1',
            name: 'GHCR',
            host: 'ghcr.io',
            username: 'robot',
            isActive: true,
            hasPassword: true,
            createdAt: '2026-11-18T00:00:00.000Z',
            updatedAt: '2026-11-18T00:00:00.000Z',
        })
        expect(JSON.stringify(view)).not.toContain('s3cret')
    })

    it('reports an empty stored credential as hasPassword: false', async () => {
        const [view] = await run(
            service.list(),
            store({
                list: () => Effect.succeed([row({ password: '' })]),
            })
        )
        expect(view?.hasPassword).toBe(false)
    })

    it('creates a registry with a normalized host', async () => {
        const created = await run(
            service.create({
                name: 'Docker Hub',
                host: 'https://index.DOCKER.io/',
                username: 'me',
                password: 'pw',
            }),
            store()
        )
        expect(created.host).toBe('docker.io')
        expect(created).not.toHaveProperty('password')
    })

    it('refuses a second credential for the same host', async () => {
        const exit = await Effect.runPromiseExit(
            service
                .create({
                    name: 'dup',
                    host: 'ghcr.io',
                    username: 'u',
                    password: 'p',
                })
                .pipe(
                    Effect.provideService(RegistriesStore, store()),
                    Effect.provideService(FleetDb, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(String(exit.cause)).toContain('already exists')
        }
    })

    it('resolves the auth payload for an image host', async () => {
        const auth = await run(
            service.authForImage('ghcr.io/org/app:1'),
            store()
        )
        expect(auth).toMatchObject({ username: 'robot' })
    })

    it('resolves no auth for a public image', async () => {
        await expect(
            run(service.authForImage('nginx:alpine'), store())
        ).resolves.toBeNull()
    })

    it('fails instead of silently pulling anonymously from a disabled credential', async () => {
        const exit = await Effect.runPromiseExit(
            service.authForImage('ghcr.io/org/app:1').pipe(
                Effect.provideService(
                    RegistriesStore,
                    store({
                        list: () => Effect.succeed([row({ isActive: false })]),
                    })
                ),
                Effect.provideService(FleetDb, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(String(exit.cause)).toContain('disabled')
        }
    })

    it('authenticates the probe through the Bearer challenge', async () => {
        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockImplementation((input, init) => {
                const url = input instanceof Request ? input.url : String(input)
                const authorization =
                    new Headers(init?.headers).get('authorization') ?? ''
                if (url.includes('/token')) {
                    return Promise.resolve(
                        new Response(JSON.stringify({ token: 't' }), {
                            status: 200,
                        })
                    )
                }
                if (authorization.startsWith('Bearer ')) {
                    return Promise.resolve(new Response(null, { status: 200 }))
                }
                return Promise.resolve(
                    new Response(null, {
                        status: 401,
                        headers: {
                            'www-authenticate':
                                'Bearer realm="https://ghcr.io/token",service="ghcr.io"',
                        },
                    })
                )
            })
        try {
            const result = await run(service.checkConnection('r1'), store())
            expect(result).toEqual({
                reachable: true,
                status: 200,
                detail: null,
            })
            expect(fetchSpy).toHaveBeenCalledTimes(3)
        } finally {
            fetchSpy.mockRestore()
        }
    })

    it('reports an unreachable registry instead of raising', async () => {
        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockRejectedValue(new Error('network down'))
        try {
            const result = await run(service.checkConnection('r1'), store())
            expect(result).toEqual({
                reachable: false,
                status: null,
                detail: expect.stringContaining('network down'),
            })
        } finally {
            fetchSpy.mockRestore()
        }
    })
})
