import { ORPCError } from '@orpc/server'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    bffServiceDraftPublishContract,
    bffServiceDraftUpdateContract,
    bffServiceDraftsContract,
    serviceCreateInputSchema,
    type projectServiceCreateInputSchema,
} from '@deployer/bff-contracts'
import type { ServiceListInput } from '@deployer/project-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { ProjectServiceSourceError } from './projects.errors'
import { buildServiceCreate, hasServiceSource } from './projects.mappers'
import { ProjectsReadService } from './services/projects-read.service'
import { ProjectsWriteService } from './services/projects-write.service'

import type z from 'zod/v4'

type CreateInput = z.output<typeof projectServiceCreateInputSchema>

function writeService(create: (input: unknown) => unknown) {
    const projects = { effect: { service: { crud: { create } } } }
    return provideTo(
        new ProjectsWriteService.live(),
        (program) =>
            program.pipe(
                Effect.provideService(ProjectReadsPort, projects as never),
                Effect.provideService(ScreenReadService, {} as never)
            ) as Effect.Effect<unknown, unknown>
    )
}

describe('BFF service draft create', () => {
    it('bypasses the source check only for draft bodies and forwards draft', async () => {
        const calls: unknown[] = []
        const service = writeService((input: unknown) => {
            calls.push(input)
            return Effect.succeed({
                body: { id: 'svc-1', name: 'web' },
            })
        })
        const setup = {
            unmet: ['group.backed'],
            intent: { kind: 'any-service' as const },
        }
        const input = {
            name: 'web',
            source: 'image',
            kind: 'application',
            draft: setup,
        } satisfies CreateInput
        expect(hasServiceSource(input)).toBe(false)
        const created = await Effect.runPromise(
            service.createService('proj-1', input)
        )
        expect(created).toEqual({ id: 'svc-1', name: 'web' })
        expect(calls).toHaveLength(1)
        expect(calls[0]).toMatchObject({
            projectId: 'proj-1',
            name: 'web',
            draft: setup,
            providerId: 'container-registry',
        })
    })

    it('still refuses an active service with no source', async () => {
        const create = vi.fn(() => Effect.succeed({ body: {} }))
        const service = writeService(create)
        const input = {
            name: 'web',
            source: 'image',
            kind: 'application',
        } satisfies CreateInput
        const failure = await Effect.runPromise(
            Effect.flip(service.createService('proj-1', input))
        )
        expect(failure).toBeInstanceOf(ProjectServiceSourceError)
        expect(create).not.toHaveBeenCalled()
    })

    it('propagates the project owner refusal unchanged', async () => {
        const conflict = new ORPCError('CONFLICT', {
            message: 'name exists',
            data: { code: 'CONFLICT' },
        })
        const service = writeService(() => Effect.fail(conflict))
        const failure = await Effect.runPromise(
            Effect.flip(
                service.createService('proj-1', {
                    name: 'web',
                    source: 'image',
                    image: 'nginx:latest',
                    kind: 'application',
                    draft: { unmet: [] },
                })
            )
        )
        expect(failure).toBe(conflict)
    })

    it('buildServiceCreate carries draft setup and source fields together', () => {
        const body = buildServiceCreate('proj-1', {
            name: 'web',
            source: 'image',
            image: 'nginx:latest',
            draft: { unmet: ['env.declared'], intent: { kind: 'any-service' } },
        })
        expect(body.draft).toEqual({
            unmet: ['env.declared'],
            intent: { kind: 'any-service' },
        })
        expect(body.providerId).toBe('container-registry')
    })
})

describe('BFF service row draft mapping', () => {
    it('maps state/revision/setup/createdBy in listServices rows', async () => {
        const row = {
            id: 'svc-1',
            projectId: 'proj-1',
            name: 'web',
            description: null,
            type: 'application',
            providerId: 'manual',
            builderId: 'manual',
            port: 3000,
            isActive: true,
            state: 'draft' as const,
            revision: 4,
            setup: { unmet: ['env.declared'], intent: { kind: 'any-service' } },
            createdBy: 'user-1',
            providerConfig: null,
            builderConfig: null,
            healthCheckPath: '/health',
            parentId: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
        }
        const listServices = vi.fn((_query: ServiceListInput) =>
            Effect.succeed({
                data: [row],
                meta: { total: 1, limit: 20, offset: 0, hasMore: false },
            })
        )
        const reads = provideTo(
            new ProjectsReadService.live(),
            (program) =>
                program.pipe(
                    Effect.provideService(ScreenReadService, {
                        listServices,
                    } as never),
                    Effect.provideService(ProjectReadsPort, {} as never)
                ) as Effect.Effect<unknown, unknown>
        )
        const page = await Effect.runPromise(
            reads.listServices({ limit: 20, offset: 0 })
        )
        expect(page.data[0]).toMatchObject({
            id: 'svc-1',
            state: 'draft',
            revision: 4,
            setup: row.setup,
            createdBy: 'user-1',
        })
    })
})

describe('BFF services draft contract wiring', () => {
    it('mounts list/update/publish/discard/adoptLegacy under services.drafts', () => {
        expect(Object.keys(bffServiceDraftsContract)).toEqual(
            expect.arrayContaining([
                'list',
                'update',
                'publish',
                'discard',
                'adoptLegacy',
            ])
        )
        const meta = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta: { '~openapi': { method: string; path: string } }
                    }
                }
            )['~orpc'].meta['~openapi']
        expect(meta(bffServiceDraftUpdateContract)).toMatchObject({
            method: 'PATCH',
            path: '/services/drafts/{draftId}',
        })
        expect(meta(bffServiceDraftPublishContract)).toMatchObject({
            method: 'POST',
            path: '/services/drafts/{draftId}/publish',
        })
        expect(
            serviceCreateInputSchema.parse({
                groupId: '11111111-1111-4111-8111-111111111111',
                name: 'web',
                source: 'image',
                draft: { unmet: [], intent: { kind: 'any-service' } },
            }).draft
        ).toEqual({ unmet: [], intent: { kind: 'any-service' } })
    })
})
