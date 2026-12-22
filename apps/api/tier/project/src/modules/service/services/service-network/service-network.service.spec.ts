import { Context, Effect, Exit, Cause, Option } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { HttpRequest } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'

import { ProjectDb } from '@/core/database/project-db'
import { ProjectInvalid } from '@/modules/project/domain/project/project.errors'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import { DnsProvider } from '@project/core/ports/dns-provider.port'

import { ServiceStore } from '../../repositories/service.repository'

import { ServiceNetworkServiceImpl } from './service-network.service'

const PROJECT = {
    id: 'p1',
    ownerId: 'owner-1',
    network: {
        dnsProviderId: 'provider-1',
        zoneId: 'zone-1',
        zoneName: 'project.example',
    },
}

function world(
    options: {
        service?: Record<string, unknown>
        headers?: Record<string, string>
    } = {}
) {
    const service = {
        id: 's1',
        projectId: 'p1',
        network: null,
        ...options.service,
    }
    const services = {
        findById: vi.fn(() => Effect.succeed(service)),
        update: vi.fn(() => Effect.succeed({ ...service })),
    }
    const projects = {
        findById: vi.fn(() => Effect.succeed(PROJECT)),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
    }
    const dns = {
        createRecord: vi.fn(() =>
            Promise.resolve({
                id: 'r1',
                name: 'app.project.example',
                type: 'A',
                content: '203.0.113.10',
                ttl: 300,
                proxied: true,
            })
        ),
        listRecords: vi.fn(() => Promise.resolve([])),
        listProviders: vi.fn(() => Promise.resolve([])),
        listZones: vi.fn(() => Promise.resolve([])),
        findZoneName: vi.fn(() => Promise.resolve(undefined)),
    }

    return {
        dns,
        run: (input: {
            name?: string
            type?: 'A' | 'AAAA' | 'CNAME' | 'TXT'
        }) =>
            new ServiceNetworkServiceImpl()
                .provisionDnsRecord(
                    's1',
                    {
                        name: input.name ?? 'app',
                        type: input.type ?? 'A',
                        content: '203.0.113.10',
                    },
                    'owner-1'
                )
                .pipe(
                    Effect.provide(
                        Context.make(ServiceStore, services as never).pipe(
                            Context.add(ProjectStore, projects as never),
                            Context.add(DnsProvider, dns as never),
                            Context.add(DatabasePort, {} as never),
                            // DNS-record tracking writes the service row inside the
                            // same transaction; the fake runs the body synchronously.
                            Context.add(ProjectDb, {
                                use: (fn: (db: unknown) => unknown) =>
                                    Effect.promise(() =>
                                        Promise.resolve(fn({}))
                                    ),
                                transaction: (effect: Effect.Effect<unknown>) =>
                                    effect,
                            } as never),
                            Context.add(ProjectAccessRepository, {} as never),
                            Context.add(HttpRequest, {
                                method: 'POST',
                                url: '/services/s1/network/records',
                                headers: options.headers ?? {
                                    cookie: 'better-auth.session_token=abc',
                                },
                            })
                        )
                    )
                ),
    }
}

describe('ServiceNetworkService.provisionDnsRecord', () => {
    it('creates the record in the PROJECT zone and forwards the caller credential', async () => {
        const t = world()
        await Effect.runPromise(t.run({ name: 'app' }))

        expect(t.dns.createRecord).toHaveBeenCalledWith(
            'provider-1',
            'zone-1',
            expect.objectContaining({
                name: 'app.project.example',
                type: 'A',
            }),
            { cookie: 'better-auth.session_token=abc' }
        )
    })

    it('ignores a service zone override that points outside the project zone', async () => {
        const t = world({
            service: {
                network: {
                    dnsProviderId: 'provider-2',
                    zoneId: 'zone-2',
                    zoneName: 'other.example',
                },
            },
        })
        await Effect.runPromise(t.run({ name: 'app' }))

        expect(t.dns.createRecord).toHaveBeenCalledWith(
            'provider-1',
            'zone-1',
            expect.anything(),
            expect.anything()
        )
    })

    it.each([
        ['zone apex', 'project.example', 'A'],
        ['bare apex', '@', 'A'],
        ['reserved host', 'api', 'A'],
        ['wildcard', '*.project.example', 'A'],
        ['type outside the allowlist', 'app', 'MX'],
    ] as const)(
        'rejects a %s before calling fleet',
        async (_name, name, type) => {
            const t = world()
            const exit = await Effect.runPromiseExit(
                t.run({ name, type: type as 'A' })
            )

            expect(Exit.isFailure(exit)).toBe(true)
            if (Exit.isFailure(exit)) {
                const failure = Cause.findErrorOption(exit.cause)
                expect(Option.isSome(failure)).toBe(true)
                if (Option.isSome(failure))
                    expect(failure.value).toBeInstanceOf(ProjectInvalid)
            }
            expect(t.dns.createRecord).not.toHaveBeenCalled()
        }
    )

    it('refuses a caller without manage access before touching fleet', async () => {
        const t = world()
        const exit = await Effect.runPromiseExit(
            new ServiceNetworkServiceImpl()
                .provisionDnsRecord(
                    's1',
                    { name: 'app', type: 'A', content: '203.0.113.10' },
                    'stranger'
                )
                .pipe(
                    Effect.provide(
                        Context.make(ServiceStore, {
                            findById: () =>
                                Effect.succeed({
                                    id: 's1',
                                    projectId: 'p1',
                                    network: null,
                                }),
                        } as never).pipe(
                            Context.add(ProjectStore, {
                                findById: () => Effect.succeed(PROJECT),
                                findCollaboratorByUserAndProject: () =>
                                    Effect.succeed(null),
                            } as never),
                            Context.add(DnsProvider, t.dns as never),
                            Context.add(DatabasePort, {} as never),
                            // DNS-record tracking writes the service row inside the
                            // same transaction; the fake runs the body synchronously.
                            Context.add(ProjectDb, {
                                use: (fn: (db: unknown) => unknown) =>
                                    Effect.promise(() =>
                                        Promise.resolve(fn({}))
                                    ),
                                transaction: (effect: Effect.Effect<unknown>) =>
                                    effect,
                            } as never),
                            Context.add(ProjectAccessRepository, {} as never),
                            Context.add(HttpRequest, {
                                method: 'POST',
                                url: '/services/s1/network/records',
                                headers: {},
                            })
                        )
                    )
                )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(t.dns.createRecord).not.toHaveBeenCalled()
    })
})
