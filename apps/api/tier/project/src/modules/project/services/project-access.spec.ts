import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { buildFilterCondition } from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    InvitationConflict,
    ProjectArchived,
    ProjectForbidden,
    TransferConflict,
    TransferForbidden,
} from '../domain/project/project.errors'
import {
    archivedFilterResolver,
    LIVE_PROJECTS_CONDITION,
    ProjectStore,
} from '../repositories/project.repository'

import { assertProjectAccess, isProjectArchived } from './project-access'

/**
 * The archived-project guard (E02): reads keep working on an archived
 * project, every non-read access refuses with `PROJECT_ARCHIVED` unless the
 * caller explicitly allows archived (archive/restore internals only), and
 * the refusal messages stay machine-recognisable by their stable prefixes.
 */

const now = '2024-01-01T00:00:00.000Z'

const archivedFixture = {
    id: 'proj-1',
    name: 'Archived Project',
    ownerId: 'owner-1',
    planId: 'free',
    archivedAt: now,
    metadata: { archivedAt: now },
}

const liveFixture = {
    id: 'proj-1',
    name: 'Live Project',
    ownerId: 'owner-1',
    planId: 'free',
    archivedAt: null,
    metadata: null,
}

type FixtureProject = typeof archivedFixture | typeof liveFixture

const store = {
    findById: vi.fn(() => Effect.succeed(archivedFixture as FixtureProject)),
    findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
}

const run = <A, E>(effect: Effect.Effect<A, E, ProjectStore | DatabasePort>) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                ProjectStore,
                store as unknown as ProjectStore['Service']
            ),
            Effect.provideService(DatabasePort, { db: {} as never })
        )
    )

describe('project access guard (archived projects)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        store.findById.mockReturnValue(Effect.succeed(archivedFixture))
        store.findCollaboratorByUserAndProject.mockReturnValue(
            Effect.succeed(null)
        )
    })

    it('ProjectArchived carries the stable prefix, kind and projectId', () => {
        const error = new ProjectArchived({ projectId: 'proj-1' })

        expect(error.kind).toBe('conflict')
        expect(error.publicData()).toEqual({ projectId: 'proj-1' })
        expect(error.publicMessage()).toBe(
            'PROJECT_ARCHIVED: this project is archived. Restore it before changing it.'
        )
    })

    it('transfer/invitation refusals carry their stable prefixes', () => {
        expect(
            new TransferForbidden({
                reason: 'TRANSFER_NOT_OWNER: only the owner.',
            }).publicMessage()
        ).toMatch(/^TRANSFER_NOT_OWNER:/)
        expect(
            new TransferConflict({
                reason: 'TRANSFER_PENDING: already pending.',
            }).publicMessage()
        ).toMatch(/^TRANSFER_PENDING:/)
        expect(
            new InvitationConflict({
                reason: 'INVITATION_EXPIRED: expired.',
            }).publicMessage()
        ).toMatch(/^INVITATION_EXPIRED:/)
    })

    it('allows reads on an archived project', async () => {
        const project = await run(
            assertProjectAccess('proj-1', 'owner-1', 'read')
        )

        expect(project).toMatchObject({ id: 'proj-1' })
    })

    it('refuses writes on an archived project with ProjectArchived', async () => {
        await expect(
            run(assertProjectAccess('proj-1', 'owner-1', 'admin'))
        ).rejects.toBeInstanceOf(ProjectArchived)
    })

    it('allows a write on an archived project only with allowArchived', async () => {
        const project = await run(
            assertProjectAccess('proj-1', 'owner-1', 'admin', {
                allowArchived: true,
            })
        )

        expect(project).toMatchObject({ id: 'proj-1' })
    })

    it('still refuses a stranger with the plain forbidden, not the archive state', async () => {
        await expect(
            run(assertProjectAccess('proj-1', 'stranger', 'admin'))
        ).rejects.toBeInstanceOf(ProjectForbidden)
    })

    it('allows writes on a live project', async () => {
        store.findById.mockReturnValue(Effect.succeed(liveFixture))

        const project = await run(
            assertProjectAccess('proj-1', 'owner-1', 'admin')
        )

        expect(project).toMatchObject({ id: 'proj-1' })
    })

    it('isProjectArchived reads the archivedAt stamp in either place', () => {
        expect(isProjectArchived(archivedFixture)).toBe(true)
        expect(isProjectArchived({ archivedAt: now })).toBe(true)
        expect(isProjectArchived({ metadata: { archivedAt: now } })).toBe(true)
        expect(isProjectArchived(liveFixture)).toBe(false)
        expect(isProjectArchived({})).toBe(false)
    })
})

/** Flatten a drizzle SQL template's string chunks for content assertions. */
function sqlText(condition: unknown): string {
    const chunks = (condition as { queryChunks?: unknown[] }).queryChunks ?? []
    return chunks
        .map((chunk) => {
            const value = (chunk as { value?: unknown }).value
            if (typeof value === 'string') return value
            if (Array.isArray(value)) return value.join(' ')
            return ''
        })
        .join(' ')
}

describe('archived list filter (repository resolver)', () => {
    it('resolves archived:false to IS NULL and archived:true to IS NOT NULL', () => {
        const live = buildFilterCondition(
            { archived: { operator: 'eq', value: false } } as never,
            { archived: archivedFilterResolver } as never
        )
        const archived = buildFilterCondition(
            { archived: { operator: 'eq', value: true } } as never,
            { archived: archivedFilterResolver } as never
        )

        expect(sqlText(live)).toContain("->>'archivedAt' IS NULL")
        expect(sqlText(live)).not.toContain('IS NOT NULL')
        expect(sqlText(archived)).toContain("->>'archivedAt' IS NOT NULL")
    })

    it('the default condition (no archived filter) is IS NULL', () => {
        expect(sqlText(LIVE_PROJECTS_CONDITION)).toContain(
            "->>'archivedAt' IS NULL"
        )
    })
})
