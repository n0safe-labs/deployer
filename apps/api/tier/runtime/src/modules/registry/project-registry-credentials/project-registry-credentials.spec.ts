import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { configureSealing } from '@deployer/schema/codecs/codec-registry'
import {
    projectRegistryCredentials,
    type ProjectRegistryCredentialRow,
} from '@deployer/schema/global/runtime/project-registry-credential'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { RuntimeConflict } from '../../../core/runtime.errors'
import { ProjectRegistryCredentialStore } from '../repositories/project-registry-credential.store'

import {
    normalizeProjectRegistryHost,
    PROJECT_REGISTRY_WRITE_ROLES,
    ProjectRegistryCredentials,
    toProjectRegistryCredentialView,
} from './project-registry-credentials'

configureSealing({
    seal: (plaintext: string) =>
        `enc:v1:${Buffer.from(plaintext, 'utf8').toString('base64')}`,
    open: (stored: string) =>
        Buffer.from(stored.replace(/^enc:v1:/, ''), 'base64').toString('utf8'),
})

function row(
    overrides: Partial<ProjectRegistryCredentialRow> = {}
): ProjectRegistryCredentialRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        name: 'GHCR',
        host: 'ghcr.io',
        username: 'deployer',
        password: 'super-secret-token',
        isActive: true,
        lastUsedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        ...overrides,
    }
}

function fakeStore(initial: ProjectRegistryCredentialRow[] = []) {
    const rows = [...initial]
    return {
        rows,
        list: vi.fn((projectId: string) =>
            Effect.succeed(
                rows.filter((entry) => entry.projectId === projectId)
            )
        ),
        findById: vi.fn((projectId: string, id: string) =>
            Effect.succeed(
                rows.find(
                    (entry) => entry.projectId === projectId && entry.id === id
                ) ?? null
            )
        ),
        findByHost: vi.fn((projectId: string, host: string) =>
            Effect.succeed(
                rows.find(
                    (entry) =>
                        entry.projectId === projectId && entry.host === host
                ) ?? null
            )
        ),
        insert: vi.fn(
            (
                input: Parameters<
                    typeof ProjectRegistryCredentialStore.live.prototype.insert
                >[0]
            ) => {
                const created = row({
                    ...input,
                    id: '33333333-3333-4333-8333-333333333333',
                })
                rows.push(created)
                return Effect.succeed(created)
            }
        ),
        update: vi.fn(
            (
                id: string,
                patch: Parameters<
                    typeof ProjectRegistryCredentialStore.live.prototype.update
                >[1]
            ) => {
                const index = rows.findIndex((entry) => entry.id === id)
                const updated = {
                    ...rows[index],
                    ...patch,
                } as ProjectRegistryCredentialRow
                rows[index] = updated
                return Effect.succeed(updated)
            }
        ),
        remove: vi.fn((projectId: string, id: string) => {
            const index = rows.findIndex(
                (entry) => entry.projectId === projectId && entry.id === id
            )
            if (index === -1) return Effect.succeed(false)
            rows.splice(index, 1)
            return Effect.succeed(true)
        }),
        markUsed: vi.fn(() => Effect.void),
    }
}

function fakeAccess(granted = true) {
    return {
        assertProjectAccess: vi.fn(() =>
            granted
                ? Effect.succeed({
                      id: '22222222-2222-4222-8222-222222222222',
                      organizationId: 'org-1',
                      ownerId: 'user-1',
                      name: 'Project',
                  })
                : Effect.fail(new Error('not a member'))
        ),
        findProjectById: vi.fn(() => Effect.succeed(null)),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
    }
}

describe('project registry credential host normalization', () => {
    it('strips scheme/trailing slash, lower-cases and maps Docker Hub aliases', () => {
        expect(normalizeProjectRegistryHost(' HTTPS://GHCR.io/ ')).toBe(
            'ghcr.io'
        )
        expect(
            normalizeProjectRegistryHost('https://index.docker.io/v1/')
        ).toBe('docker.io')
        expect(normalizeProjectRegistryHost('registry.example:5000/')).toBe(
            'registry.example:5000'
        )
    })

    it('refuses a URL with a path or a user', () => {
        expect(normalizeProjectRegistryHost('ghcr.io/team')).toBeNull()
        expect(normalizeProjectRegistryHost('user@ghcr.io')).toBeNull()
        expect(normalizeProjectRegistryHost('   ')).toBeNull()
    })
})

describe('project registry credentials at rest', () => {
    it('seals the password column: the stored driver value has no plaintext', () => {
        const stored =
            projectRegistryCredentials.password.mapToDriverValue(
                'super-secret-token'
            )
        expect(stored).toMatch(/^enc:v1:/)
        expect(stored).not.toContain('super-secret-token')
        expect(
            projectRegistryCredentials.password.mapFromDriverValue(stored)
        ).toBe('super-secret-token')
    })

    it('never returns the password in the read model', () => {
        const view = toProjectRegistryCredentialView(row())
        expect(view.hasPassword).toBe(true)
        expect(JSON.stringify(view)).not.toContain('super-secret-token')
        expect('password' in view).toBe(false)
    })
})

describe('project registry credential writes', () => {
    it('normalizes the host and stores the password for a new credential', async () => {
        const store = fakeStore()
        const access = fakeAccess()
        const service = new ProjectRegistryCredentials.live()
        const result = await Effect.runPromise(
            service
                .save('user-1', {
                    projectId: '22222222-2222-4222-8222-222222222222',
                    name: ' GHCR ',
                    host: 'https://GHCR.io/',
                    username: ' deployer ',
                    password: 'token',
                })
                .pipe(
                    Effect.provideService(
                        ProjectRegistryCredentialStore,
                        store as never
                    ),
                    Effect.provideService(ProjectAccessService, access as never)
                ) as Effect.Effect<unknown, unknown>
        )

        expect(store.insert).toHaveBeenCalledWith({
            projectId: '22222222-2222-4222-8222-222222222222',
            name: 'GHCR',
            host: 'ghcr.io',
            username: 'deployer',
            password: 'token',
            isActive: true,
        })
        expect(result).toMatchObject({
            host: 'ghcr.io',
            username: 'deployer',
            hasPassword: true,
        })
        expect(access.assertProjectAccess).toHaveBeenCalledWith(
            '22222222-2222-4222-8222-222222222222',
            'user-1',
            [...PROJECT_REGISTRY_WRITE_ROLES]
        )
    })

    it('refuses a second credential for the same host in one project', async () => {
        const store = fakeStore([row()])
        const service = new ProjectRegistryCredentials.live()
        await expect(
            Effect.runPromise(
                service
                    .save('user-1', {
                        projectId: '22222222-2222-4222-8222-222222222222',
                        name: 'Another',
                        host: 'https://ghcr.io',
                        username: 'someone',
                        password: 'other',
                    })
                    .pipe(
                        Effect.provideService(
                            ProjectRegistryCredentialStore,
                            store as never
                        ),
                        Effect.provideService(
                            ProjectAccessService,
                            fakeAccess() as never
                        )
                    ) as Effect.Effect<unknown, unknown>
            )
        ).rejects.toBeInstanceOf(RuntimeConflict)
        expect(store.insert).not.toHaveBeenCalled()
    })

    it('keeps the stored secret when an update omits the password', async () => {
        const store = fakeStore([row()])
        const service = new ProjectRegistryCredentials.live()
        await Effect.runPromise(
            service
                .save('user-1', {
                    id: '11111111-1111-4111-8111-111111111111',
                    projectId: '22222222-2222-4222-8222-222222222222',
                    name: 'GHCR main',
                    host: 'ghcr.io',
                    username: 'deployer',
                })
                .pipe(
                    Effect.provideService(
                        ProjectRegistryCredentialStore,
                        store as never
                    ),
                    Effect.provideService(
                        ProjectAccessService,
                        fakeAccess() as never
                    )
                ) as Effect.Effect<unknown, unknown>
        )
        expect(store.update).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
            expect.objectContaining({
                name: 'GHCR main',
                host: 'ghcr.io',
            })
        )
        expect(store.update.mock.calls[0]?.[1]).not.toHaveProperty('password')
    })
})
