import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DbService } from '@deployer/env'
import type { NodeConfigRow } from '@deployer/node-state'
import type { DeployedReleaseRow } from '@deployer/schema/local'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    ServiceReleaseError,
    type ServiceDatabaseProvisionerShape,
} from './service-database'
import {
    ServiceDatabaseBootstrap,
    shouldBootstrapServiceDatabases,
} from './service-database-bootstrap'

import type {
    SaveDeployedReleaseInput,
    UpgradeRepository,
} from '../upgrade/upgrade.repository'

const adminUrl = 'postgresql://admin@global-db:5432/postgres'

const existingRelease = {
    key: 'current',
    releaseVersion: '1.0.0',
    servicesJson: [
        { name: 'health', version: '1.0.0', image: 'registry.example/health:1.0.0' },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
}

const nodeRow = (setupState: NodeConfigRow['setupState']): NodeConfigRow =>
    ({ setupState }) as unknown as NodeConfigRow

type FakeInput = {
    readonly selected: readonly DbService[]
    readonly row: NodeConfigRow | null
    readonly adminDatabaseUrl: string | null
    readonly findFails?: boolean
    readonly bootstrapFailure?: ServiceReleaseError
    /** Defaults to an already recorded release, so only seed tests write. */
    readonly deployed?: DeployedReleaseRow | null
    readonly saveFails?: boolean
}

const fakeProvisioner = (input: FakeInput) => {
    const calls = { selected: 0, bootstrap: 0, adminDatabaseUrl: 0 }
    const provisioner = {
        selected: () =>
            Effect.sync(() => {
                calls.selected += 1
                return input.selected
            }),
        ensure: () => Effect.void,
        migrate: () => Effect.void,
        platformDatabase: () => Effect.void,
        bootstrap: (): ReturnType<
            ServiceDatabaseProvisionerShape['bootstrap']
        > => {
            calls.bootstrap += 1
            if (input.bootstrapFailure !== undefined)
                return Effect.fail(input.bootstrapFailure)
            return Effect.succeed({
                skipped: input.selected.length === 0,
                services: input.selected,
            })
        },
        adminDatabaseUrl: () =>
            Effect.sync(() => {
                calls.adminDatabaseUrl += 1
                return input.adminDatabaseUrl
            }),
    } satisfies ServiceDatabaseProvisionerShape
    return { provisioner, calls }
}

const fakeNodeConfig = (input: FakeInput): LocalNodeConfig['Service'] =>
    ({
        find: () =>
            input.findFails === true
                ? Effect.fail(new Error('node_config is unreadable'))
                : Effect.succeed(input.row),
    }) as unknown as LocalNodeConfig['Service']

const fakeRepository = (input: FakeInput) => {
    const saved: SaveDeployedReleaseInput[] = []
    const repository = {
        deployedRelease: () =>
            Effect.succeed(
                input.deployed === undefined ? existingRelease : input.deployed
            ),
        saveDeployedRelease: (value: SaveDeployedReleaseInput) => {
            saved.push(value)
            return Effect.succeed(
                input.saveFails === true
                    ? null
                    : ({
                          ...existingRelease,
                          releaseVersion: value.releaseVersion,
                          servicesJson: [...value.services],
                      })
            )
        },
    } as unknown as UpgradeRepository['Service']
    return { repository, saved }
}

const makeBootstrap = (input: FakeInput) => {
    const { provisioner, calls } = fakeProvisioner(input)
    const { repository, saved } = fakeRepository(input)
    return {
        service: new ServiceDatabaseBootstrap(
            provisioner,
            fakeNodeConfig(input),
            repository
        ),
        calls,
        saved,
    }
}

/** Restores every touched variable in a `finally`, so a failure cannot leak it. */
const withEnv = async (
    vars: Readonly<Record<string, string | undefined>>,
    run: () => Promise<void>
): Promise<void> => {
    const previous = new Map<string, string | undefined>()
    for (const key of Object.keys(vars)) previous.set(key, process.env[key])
    try {
        for (const [key, value] of Object.entries(vars)) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
        await run()
    } finally {
        for (const [key, value] of previous) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
    }
}

const withPlatformFlag = (
    value: string | undefined,
    run: () => Promise<void>
): Promise<void> => withEnv({ ORCHESTRATOR_RUNS_PLATFORM: value }, run)

const muteLogger = () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('shouldBootstrapServiceDatabases', () => {
    const configured = {
        setupState: 'setup_done',
        selectedServices: ['health'],
        adminDatabaseUrl: adminUrl,
    }

    it('runs for a configured install with an admin URL', () => {
        expect(shouldBootstrapServiceDatabases(configured)).toEqual({
            run: true,
        })
    })

    it('skips an unconfigured node before any other rule', () => {
        const decision = shouldBootstrapServiceDatabases({
            ...configured,
            setupState: 'not_started',
            selectedServices: [],
            adminDatabaseUrl: null,
        })

        expect(decision).toMatchObject({
            run: false,
            code: 'NODE_NOT_CONFIGURED',
        })
        if (!decision.run) expect(decision.fatal).toBeUndefined()
    })

    it('skips a configured node with no selected service', () => {
        const decision = shouldBootstrapServiceDatabases({
            ...configured,
            selectedServices: [],
            adminDatabaseUrl: null,
        })

        expect(decision).toMatchObject({
            run: false,
            code: 'NO_SERVICE_DB_SPLIT',
        })
        if (!decision.run) {
            expect(decision.fatal).toBeUndefined()
            expect(decision.reason).toContain('no database-owning services')
        }
    })

    it('fails a configured install without an admin URL', () => {
        for (const adminDatabaseUrl of [null, '', '   ']) {
            expect(
                shouldBootstrapServiceDatabases({
                    ...configured,
                    adminDatabaseUrl,
                })
            ).toMatchObject({
                run: false,
                fatal: true,
                code: 'ADMIN_DATABASE_URL_MISSING',
            })
        }
    })

    it('names services and platform_db in the missing-admin-URL refusal', () => {
        const decision = shouldBootstrapServiceDatabases({
            setupState: 'setup_done',
            selectedServices: ['health', 'identity'],
            adminDatabaseUrl: null,
        })

        expect(decision).toMatchObject({
            run: false,
            fatal: true,
            code: 'ADMIN_DATABASE_URL_MISSING',
        })
        if (!decision.run) {
            expect(decision.reason).toContain('services [health, identity]')
            expect(decision.reason).toContain('platform_db')
            expect(decision.reason).toContain('no admin database URL')
        }
    })
})

describe('ServiceDatabaseBootstrap', () => {
    it('skips a fresh install and never calls bootstrap', async () => {
        await withPlatformFlag(undefined, async () => {
            const log = vi
                .spyOn(Logger.prototype, 'log')
                .mockImplementation(() => undefined)
            const { service, calls } = makeBootstrap({
                selected: ['health'],
                row: nodeRow('not_started'),
                adminDatabaseUrl: adminUrl,
            })

            await service.onApplicationBootstrap()

            expect(calls.bootstrap).toBe(0)
            expect(log).toHaveBeenCalledWith(
                expect.stringContaining('node not configured yet')
            )
        })
    })

    it('treats an unreadable node config like a fresh install', async () => {
        await withPlatformFlag(undefined, async () => {
            muteLogger()
            const { service, calls } = makeBootstrap({
                selected: ['health'],
                row: null,
                adminDatabaseUrl: adminUrl,
                findFails: true,
            })

            await service.onApplicationBootstrap()

            expect(calls.bootstrap).toBe(0)
        })
    })

    it('skips a configured node with no selected service', async () => {
        await withPlatformFlag(undefined, async () => {
            muteLogger()
            const { service, calls } = makeBootstrap({
                selected: [],
                row: nodeRow('setup_done'),
                adminDatabaseUrl: null,
            })

            await service.onApplicationBootstrap()

            expect(calls.bootstrap).toBe(0)
        })
    })

    it('fails the boot when the admin URL is missing on a configured install', async () => {
        await withPlatformFlag(undefined, async () => {
            muteLogger()
            const { service, calls } = makeBootstrap({
                selected: ['health'],
                row: nodeRow('setup_done'),
                adminDatabaseUrl: null,
            })

            await expect(service.onApplicationBootstrap()).rejects.toThrow(
                /services \[health\].*no admin database URL/
            )
            expect(calls.bootstrap).toBe(0)
        })
    })

    it('bootstraps a configured install with mandatory split and logs the service names', async () => {
        await withPlatformFlag(undefined, async () => {
            const log = vi
                .spyOn(Logger.prototype, 'log')
                .mockImplementation(() => undefined)
            const { service, calls } = makeBootstrap({
                selected: ['health'],
                row: nodeRow('setup_done'),
                adminDatabaseUrl: adminUrl,
            })

            await service.onApplicationBootstrap()

            expect(calls.bootstrap).toBe(1)
            expect(log).toHaveBeenCalledWith(
                'Service databases ready: health'
            )
        })
    })

    it('fails the boot with the code and service on failure', async () => {
        await withPlatformFlag(undefined, async () => {
            muteLogger()
            const { service } = makeBootstrap({
                selected: ['health'],
                row: nodeRow('setup_done'),
                adminDatabaseUrl: adminUrl,
                bootstrapFailure: new ServiceReleaseError({
                    code: 'UPGRADE_SERVICE_DB_SETUP_FAILED',
                    service: 'health',
                    reason: 'role creation failed (SQLSTATE 42501)',
                }),
            })

            await expect(service.onApplicationBootstrap()).rejects.toThrow(
                /UPGRADE_SERVICE_DB_SETUP_FAILED for health.*42501/
            )
        })
    })

    it('records the initial deployed release once on a configured node', async () => {
        await withEnv(
            {
                DEPLOYER_RELEASE_VERSION: '1.2.3',
                DEPLOYER_VERSION: undefined,
                DEPLOYER_SVC_HEALTH_IMAGE: 'registry.example/health:1.2.3',
            },
            async () => {
                muteLogger()
                const { service, saved } = makeBootstrap({
                    selected: [],
                    row: nodeRow('setup_done'),
                    adminDatabaseUrl: null,
                    deployed: null,
                })

                await service.onApplicationBootstrap()

                expect(saved).toHaveLength(1)
                expect(saved[0]?.releaseVersion).toBe('1.2.3')
                expect(saved[0]?.services).toContainEqual({
                    name: 'health',
                    version: '1.2.3',
                    image: 'registry.example/health:1.2.3',
                })
            }
        )
    })

    it('never overwrites an existing deployed release', async () => {
        await withPlatformFlag(undefined, async () => {
            muteLogger()
            const { service, saved } = makeBootstrap({
                selected: [],
                row: nodeRow('setup_done'),
                adminDatabaseUrl: null,
                deployed: existingRelease,
            })

            await service.onApplicationBootstrap()

            expect(saved).toHaveLength(0)
        })
    })

    it('does not seed a release before setup is done', async () => {
        await withPlatformFlag(undefined, async () => {
            muteLogger()
            const { service, saved } = makeBootstrap({
                selected: [],
                row: nodeRow('setup_in_progress'),
                adminDatabaseUrl: null,
                deployed: null,
            })

            await service.onApplicationBootstrap()

            expect(saved).toHaveLength(0)
        })
    })

    it('continues boot when the release seed cannot be written', async () => {
        await withEnv(
            {
                DEPLOYER_RELEASE_VERSION: '1.2.3',
                DEPLOYER_VERSION: undefined,
                DEPLOYER_SVC_HEALTH_IMAGE: 'registry.example/health:1.2.3',
            },
            async () => {
                const log = vi
                    .spyOn(Logger.prototype, 'log')
                    .mockImplementation(() => undefined)
                const warn = vi
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined)
                const { service, saved } = makeBootstrap({
                    selected: [],
                    row: nodeRow('setup_done'),
                    adminDatabaseUrl: null,
                    deployed: null,
                    saveFails: true,
                })

                await service.onApplicationBootstrap()

                expect(saved).toHaveLength(1)
                expect(log).not.toHaveBeenCalledWith(
                    expect.stringContaining('deployed release seed')
                )
                expect(warn).toHaveBeenCalledWith(
                    expect.stringContaining('not recorded')
                )
            }
        )
    })

    it('does nothing when the platform boot is disabled', async () => {
        await withPlatformFlag('false', async () => {
            muteLogger()
            const { service, calls } = makeBootstrap({
                selected: ['health'],
                row: nodeRow('setup_done'),
                adminDatabaseUrl: adminUrl,
            })

            await service.onApplicationBootstrap()

            expect(calls.selected).toBe(0)
            expect(calls.bootstrap).toBe(0)
        })
    })
})
