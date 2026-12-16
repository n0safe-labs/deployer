import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    CloudAccountRow,
    CloudAccountValidationRow,
} from '@deployer/schema/global/fleet/cloud'

import {
    FleetConflict,
    FleetNotFound,
    FleetUnauthorized,
} from '@/core/fleet.errors'

import { CloudProviderApis } from '../../providers/cloud-provider-apis.service'
import { CloudProviderError } from '../../providers/cloud-provider.error'
import {
    CloudAccountsStore,
    type CloudAccountsStoreShape,
} from '../../repositories/cloud-accounts.repository'
import {
    CloudServersStore,
    type CloudServersStoreShape,
} from '../../repositories/cloud-servers.repository'

import { CloudAccountsService } from './cloud-accounts.service'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const now = new Date('2026-12-05T10:00:00.000Z')

function row(overrides: Partial<CloudAccountRow> = {}): CloudAccountRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        provider: 'hetzner',
        label: 'main',
        apiToken: 'tok-secret',
        isActive: true,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function setup(
    options: { rows?: CloudAccountRow[]; servers?: unknown[] } = {}
) {
    const rows = options.rows ?? [row()]
    const validations: CloudAccountValidationRow[] = []
    const recordValidation = vi.fn(
        (values: {
            accountId: string
            valid: boolean
            detail?: string | null
            checkedAt?: Date
            actorId?: string | null
        }) => {
            const created: CloudAccountValidationRow = {
                id: `val-${String(validations.length + 1)}`,
                accountId: values.accountId,
                valid: values.valid,
                detail: values.detail ?? null,
                checkedAt: values.checkedAt ?? now,
                actorId: values.actorId ?? null,
                createdAt: now,
            }
            validations.push(created)
            return Effect.succeed(created)
        }
    )
    const listValidations = vi.fn((accountId: string, limit = 50) =>
        Effect.succeed(
            validations
                .filter((entry) => entry.accountId === accountId)
                .slice(0, limit)
        )
    )
    const store = {
        list: vi.fn(() => Effect.succeed(rows)),
        findById: vi.fn((id: string) =>
            Effect.succeed(rows.find((entry) => entry.id === id) ?? null)
        ),
        findByProviderLabel: vi.fn((provider: string, label: string) =>
            Effect.succeed(
                rows.find(
                    (entry) =>
                        entry.provider === provider && entry.label === label
                ) ?? null
            )
        ),
        create: vi.fn((values: Partial<CloudAccountRow>) =>
            Effect.succeed(
                row({
                    ...values,
                    id: '22222222-2222-4222-8222-222222222222',
                })
            )
        ),
        updateById: vi.fn((id: string, values: Partial<CloudAccountRow>) =>
            Effect.succeed(
                rows.find((entry) => entry.id === id)
                    ? row({ ...rows[0], ...values, id })
                    : null
            )
        ),
        deleteById: vi.fn(() => Effect.succeed(1)),
        recordValidation,
        listValidations,
    }
    const servers = {
        listByAccount: vi.fn(() => Effect.succeed(options.servers ?? [])),
    }
    const validateToken = vi.fn<() => Promise<void>>(() =>
        Promise.resolve(undefined)
    )
    const api = { validateToken } as never
    const apis = {
        forToken: vi.fn(() => api),
    }
    const service = provideTo(
        new CloudAccountsService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    CloudAccountsStore,
                    store as unknown as CloudAccountsStoreShape
                ),
                Effect.provideService(
                    CloudServersStore,
                    servers as unknown as CloudServersStoreShape
                ),
                Effect.provideService(
                    CloudProviderApis,
                    apis as unknown as CloudProviderApis['Service']
                )
            ) as Effect.Effect<unknown>
    )
    return {
        service,
        store,
        servers,
        apis,
        validateToken,
        validations,
        recordValidation,
        listValidations,
    }
}

describe('CloudAccountsService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('validates the token before persisting and never returns it', async () => {
        const { service, store, validateToken } = setup()

        const view = await run(
            service.create({
                provider: 'hetzner',
                label: 'production',
                apiToken: 'tok-new',
            })
        )

        expect(validateToken).toHaveBeenCalledTimes(1)
        expect(store.create).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'hetzner',
                label: 'production',
                apiToken: 'tok-new',
                isActive: true,
            })
        )
        expect(view).toMatchObject({
            provider: 'hetzner',
            label: 'production',
            isActive: true,
        })
        expect(JSON.stringify(view)).not.toContain('tok-new')
        expect('apiToken' in view).toBe(false)
    })

    it('refuses an invalid token and writes no row', async () => {
        const { service, store, validateToken } = setup()
        validateToken.mockRejectedValueOnce(
            new CloudProviderError('unauthorized', 'invalid token', 401)
        )

        await expect(
            run(
                service.create({
                    provider: 'hetzner',
                    label: 'production',
                    apiToken: 'tok-bad',
                })
            )
        ).rejects.toBeInstanceOf(FleetUnauthorized)
        expect(store.create).not.toHaveBeenCalled()
    })

    it('reports an invalid stored credential instead of throwing from validate', async () => {
        const { service, validateToken } = setup()
        validateToken.mockRejectedValueOnce(
            new CloudProviderError('unauthorized', 'revoked', 401)
        )

        const result = await run(
            service.validate('11111111-1111-4111-8111-111111111111')
        )
        expect(result.valid).toBe(false)
        expect(result.detail).toContain('revoked')
        expect(JSON.stringify(result)).not.toContain('tok-secret')
    })

    it('refuses to delete an account that still has server records', async () => {
        const { service, store } = setup({ servers: [{ id: 's1' }] })

        await expect(
            run(service.remove('11111111-1111-4111-8111-111111111111'))
        ).rejects.toBeInstanceOf(FleetConflict)
        expect(store.deleteById).not.toHaveBeenCalled()
    })

    it('requires an existing account', async () => {
        const { service } = setup({ rows: [] })
        await expect(
            run(service.validate('11111111-1111-4111-8111-111111111111'))
        ).rejects.toBeInstanceOf(FleetNotFound)
    })

    it('persists every validation attempt, redacted, and lists the timeline', async () => {
        const { service, validations } = setup()
        await run(service.validate('11111111-1111-4111-8111-111111111111'))
        expect(validations).toHaveLength(1)
        expect(validations[0]).toMatchObject({
            accountId: '11111111-1111-4111-8111-111111111111',
            valid: true,
            detail: null,
        })

        const invalid = setup()
        invalid.validateToken.mockRejectedValueOnce(
            new CloudProviderError('unauthorized', 'revoked tok-secret', 401)
        )
        await run(
            invalid.service.validate('11111111-1111-4111-8111-111111111111')
        )
        expect(invalid.validations[0]).toMatchObject({ valid: false })
        expect(invalid.validations[0]?.detail).toContain('revoked')
        expect(JSON.stringify(invalid.validations)).not.toContain('tok-secret')

        const listed = await run(
            invalid.service.listValidations(
                '11111111-1111-4111-8111-111111111111'
            )
        )
        expect(listed).toHaveLength(1)
        expect(listed[0]).toMatchObject({
            accountId: '11111111-1111-4111-8111-111111111111',
            valid: false,
        })
    })

    it('records token checks made during create and update', async () => {
        const { service, validations } = setup()
        await run(
            service.create({
                provider: 'hetzner',
                label: 'prod',
                apiToken: 'tok-new',
            })
        )
        expect(validations).toHaveLength(1)
        expect(validations[0]).toMatchObject({ valid: true })

        await run(
            service.update('11111111-1111-4111-8111-111111111111', {
                apiToken: 'tok-rotated',
            })
        )
        expect(validations).toHaveLength(2)
        expect(validations[1]).toMatchObject({ valid: true })
    })

    it('refuses to list validations for a missing account', async () => {
        const { service } = setup({ rows: [] })
        await expect(
            run(service.listValidations('11111111-1111-4111-8111-111111111111'))
        ).rejects.toBeInstanceOf(FleetNotFound)
    })
})
