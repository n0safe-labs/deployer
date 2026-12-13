import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { ProjectServiceRow } from '@deployer/bff-contracts'
import type { ServiceListInput } from '@deployer/project-contracts'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'

import {
    ProjectsReadService,
    type ProjectsReadServiceShape,
} from '../../projects/services/projects-read.service'
import {
    ScreenReadService,
    type ScreenReadServiceShape,
} from '../../../shared/screen-read/services/screen-read.service'

import { ServiceListService } from './service-list.service'

const QUERY: ServiceListInput = { limit: 100, offset: 0 }

function serviceRow(id: string): ProjectServiceRow {
    return {
        id,
        name: `service-${id}`,
        description: null,
        type: 'application',
        providerId: 'github',
        port: null,
        active: true,
        updatedAt: '2026-12-01T00:00:00.000Z',
        latestRelease: null,
    }
}

const META = { total: 2, limit: 100, hasMore: false, offset: 0 }

function makeService(
    options: {
        rows?: ProjectServiceRow[]
        releases?: {
            id: string
            serviceId: string
            status: 'success' | 'failed'
            createdAt: string
        }[]
        releaseFails?: boolean
    } = {}
) {
    const rows = options.rows ?? [serviceRow('a'), serviceRow('b')]
    const listServices = vi.fn(() =>
        Effect.succeed({ data: rows, meta: { ...META, total: rows.length } })
    )
    const listDeployments = vi.fn(() =>
        options.releaseFails === true
            ? Effect.fail(new Error('runtime unavailable'))
            : Effect.succeed({
                  data: options.releases ?? [],
                  meta: { total: options.releases?.length ?? 0 },
              })
    )
    const projects = { listServices } as unknown as ProjectsReadServiceShape
    const screen = {
        listDeployments,
    } as unknown as ScreenReadServiceShape

    return {
        service: provideTo(new ServiceListService.live(), (program) =>
            program.pipe(
                Effect.provideService(ProjectsReadService, projects),
                Effect.provideService(ScreenReadService, screen),
                // `ScreenReadService` keeps its port requirements in its shape; the reads
                // themselves are already faked above, so these only satisfy the type channel.
                Effect.provideService(ProjectReadsPort, {} as never),
                Effect.provideService(RuntimeReadsPort, {} as never)
            )
        ),
        listDeployments,
    }
}

describe('ServiceListService.list', () => {
    it('joins the newest release per service with one deployment read', async () => {
        const { service, listDeployments } = makeService({
            releases: [
                {
                    id: 'run-old',
                    serviceId: 'a',
                    status: 'success',
                    createdAt: '2026-12-01T10:00:00.000Z',
                },
                {
                    id: 'run-new',
                    serviceId: 'a',
                    status: 'failed',
                    createdAt: '2026-12-02T10:00:00.000Z',
                },
                {
                    id: 'run-b',
                    serviceId: 'b',
                    status: 'success',
                    createdAt: '2026-11-30T10:00:00.000Z',
                },
            ],
        })

        const page = await Effect.runPromise(service.list(QUERY))

        expect(listDeployments).toHaveBeenCalledTimes(1)
        expect(listDeployments).toHaveBeenCalledWith({
            limit: 100,
            offset: 0,
            filter: {
                serviceId: {
                    operator: 'in',
                    value: ['a', 'b'],
                },
            },
        })
        expect(page.data).toEqual([
            expect.objectContaining({
                id: 'a',
                latestRelease: {
                    id: 'run-new',
                    status: 'failed',
                    createdAt: '2026-12-02T10:00:00.000Z',
                },
            }),
            expect.objectContaining({
                id: 'b',
                latestRelease: {
                    id: 'run-b',
                    status: 'success',
                    createdAt: '2026-11-30T10:00:00.000Z',
                },
            }),
        ])
        expect(page.meta).toEqual({ ...META, total: 2 })
    })

    it('answers an empty page without reading deployments', async () => {
        const { service, listDeployments } = makeService({ rows: [] })

        const page = await Effect.runPromise(service.list(QUERY))

        expect(listDeployments).not.toHaveBeenCalled()
        expect(page).toEqual({
            data: [],
            meta: { ...META, total: 0 },
        })
    })

    it('leaves latestRelease null when the deployment read fails', async () => {
        const { service } = makeService({ releaseFails: true })

        const page = await Effect.runPromise(service.list(QUERY))

        expect(page.data).toHaveLength(2)
        expect(page.data.every((row) => row.latestRelease === null)).toBe(true)
    })
})
