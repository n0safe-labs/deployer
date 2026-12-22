import { describe, expect, it } from 'vitest'

import type { BffConfigRepoPlan } from '@deployer/bff-contracts/modules/config-repo/config-repo'

import {
    applyConfirmationProblem,
    applyResultViewModel,
    classifyConfigRepoError,
    CONFIG_REPO_COPY,
    connectionFormToInput,
    connectionView,
    connectionsView,
    driftViewModel,
    errorTitle,
    historyViewModel,
    isStaleConfigRepoConflict,
    managedViewModel,
    planViewModel,
    publishConfirmationProblem,
    publishFormToDraft,
    publishPreviewViewModel,
    publishResultViewModel,
    redactRemoteUrl,
    rollbackConfirmationProblem,
    rollbackResultViewModel,
    statusViewModel,
    syncViewModel,
} from './config-repo-model'

const CONNECTION = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-a',
    name: 'platform',
    provider: 'github' as const,
    remoteUrl: 'https://user:secret@github.com/acme/config.git',
    branch: 'main',
    hasAccessToken: true,
    isActive: true,
    createdBy: 'admin-1',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
}

const STATUS = {
    head: {
        sha: 'a'.repeat(40),
        parents: [],
        authorName: 'Ada',
        authorEmail: 'ada@example.test',
        authoredAt: '2026-12-16T09:00:00.000Z',
        subject: 'config',
        trust: {
            status: 'untrusted' as const,
            via: null,
            signerFingerprint: null,
        },
    },
    remoteUrl: 'https://x-access-token:secret@github.com/acme/config.git',
    branch: 'main',
    dirty: false,
    policy: {
        trustedSigners: [],
        trustedAuthors: [],
        allowUntrusted: false,
    },
    revisionCount: 2,
}

const DRIFT = {
    commit: 'a'.repeat(40),
    planHash: 'plan-hash',
    drifted: true,
    projects: [
        {
            project: 'acme',
            projectId: '22222222-2222-4222-8222-222222222222',
            managed: true,
            changes: [
                {
                    entity: 'service',
                    name: 'web',
                    action: 'update' as const,
                    fields: ['image', 'replicas'],
                },
            ],
        },
    ],
    unmanaged: {
        projects: ['legacy'],
        services: [{ project: 'acme', name: 'sidecar' }],
        environments: [],
    },
}

const PLAN = {
    commit: 'b'.repeat(40),
    planHash: 'plan-hash-full',
    trust: {
        status: 'trusted' as const,
        via: 'author' as const,
        signerFingerprint: null,
    },
    organization: 'acme',
    projects: [
        {
            project: 'acme',
            projectId: null,
            manifestHash: 'manifest-hash',
            planHash: 'project-plan-hash',
            noop: false,
            summary: {
                create: 1,
                update: 1,
                unchanged: 0,
                remove: 0,
                manual: 0,
                errors: 0,
            },
            changes: [
                {
                    entity: 'service',
                    name: 'web',
                    action: 'update' as const,
                    fields: [
                        {
                            field: 'image',
                            from: 'ghcr.io/acme/web:1',
                            to: 'secret-value-never-rendered',
                        },
                    ],
                },
            ],
            issues: [],
            resolvedConfig: {
                project: { secret: 'secret-value-never-rendered' },
                services: {},
            },
            preview: null,
        },
    ],
    errors: [],
    summary: { create: 1, update: 1, unchanged: 0, errors: 0 },
} satisfies BffConfigRepoPlan

const PREVIEW = {
    files: [
        {
            path: 'projects/acme/project.yaml',
            content: 'kind: Project\nsecret: never-rendered',
        },
    ],
    fileDiff: [
        { path: 'projects/acme/project.yaml', status: 'modified' as const },
    ],
    previewHash: 'preview-hash-full',
    baseCommit: 'c'.repeat(40),
    branch: 'main',
    mode: 'pull-request' as const,
    dirty: false,
    canPublish: true,
    blockers: [],
}

const PUBLISH_RESULT = {
    mode: 'pull-request' as const,
    commit: 'd'.repeat(40),
    branch: 'config/publish-abc',
    pushed: true,
    pullRequestUrl:
        'https://github.com/acme/config/compare/main...config/publish-abc',
    pullRequestCreated: false,
    compareUrl:
        'https://github.com/acme/config/compare/main...config/publish-abc',
    previewHash: 'preview-hash-full',
    publishedAt: '2026-12-16T10:00:00.000Z',
}

describe('config repo connection model', () => {
    it('redacts credentials and never renders a token from connection view', () => {
        expect(redactRemoteUrl(CONNECTION.remoteUrl)).toBe(
            'https://github.com/acme/config.git'
        )
        expect(redactRemoteUrl('git@github.com:acme/config.git')).toBe(
            'git@github.com:acme/config.git'
        )
        const view = connectionView(CONNECTION)
        expect(view).toMatchObject({
            name: 'platform',
            providerLabel: 'GitHub',
            remoteUrl: 'https://github.com/acme/config.git',
            tokenLabel: CONFIG_REPO_COPY.connectionTokenStored,
        })
        expect(JSON.stringify(view)).not.toContain('secret')
        expect(connectionsView({ connections: [CONNECTION] })).toHaveLength(1)
        expect(connectionsView(undefined)).toEqual([])
    })

    it('maps the connect form without sending an empty token or provider', () => {
        const input = connectionFormToInput({
            name: ' platform ',
            provider: '',
            remoteUrl: ' https://github.com/acme/config.git ',
            branch: '',
            accessToken: '',
        })
        expect(input).toEqual({
            name: 'platform',
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'main',
        })
        expect(input).not.toHaveProperty('accessToken')
        const withToken = connectionFormToInput({
            name: 'platform',
            provider: 'gitlab',
            remoteUrl: 'https://gitlab.com/acme/config.git',
            branch: 'release',
            accessToken: 'tok',
        })
        expect(withToken).toMatchObject({
            provider: 'gitlab',
            branch: 'release',
            accessToken: 'tok',
        })
    })
})

describe('config repo status, drift and plan models', () => {
    it('reports dirty/trust honestly and redacts status remote URL', () => {
        const view = statusViewModel(STATUS)
        expect(view.dirtyLabel).toBe(CONFIG_REPO_COPY.statusClean)
        expect(view.headline).toBe(CONFIG_REPO_COPY.statusUntrusted)
        expect(view.untrusted).toBe(true)
        expect(view.remoteUrl).toBe('https://github.com/acme/config.git')
        expect(JSON.stringify(view)).not.toContain('secret')
        const empty = statusViewModel({
            ...STATUS,
            head: null,
            remoteUrl: null,
        })
        expect(empty.headline).toBe(CONFIG_REPO_COPY.statusNoCommits)
        expect(view.branch).toBe('main')
    })

    it('summarises drift with field/entity names only, never resolved values', () => {
        const view = driftViewModel(DRIFT)
        expect(view.drifted).toBe(true)
        expect(view.headline).toBe(CONFIG_REPO_COPY.driftDriftedHeadline)
        expect(view.projects[0]?.changes[0]).toMatchObject({
            entity: 'service',
            name: 'web',
            fieldsLabel: 'image, replicas',
        })
        expect(view.unmanaged).toHaveLength(2)
        expect(view.hasUnmanaged).toBe(true)
        expect(JSON.stringify(view)).not.toContain('resolved')
        expect(view.changeCount).toBe(1)
    })

    it('summarises plan changes and validates exact apply hash confirmation', () => {
        const view = planViewModel(PLAN)
        expect(view.canApply).toBe(true)
        expect(view.planHash).toBe(PLAN.planHash)
        expect(view.projects[0]?.changes[0]?.fieldsLabel).toBe('image')
        expect(JSON.stringify(view)).not.toContain(
            'secret-value-never-rendered'
        )
        expect(applyConfirmationProblem(PLAN, '')).toBe(
            CONFIG_REPO_COPY.planExpectedHashMismatch
        )
        expect(applyConfirmationProblem(PLAN, 'wrong')).toBe(
            CONFIG_REPO_COPY.planExpectedHashMismatch
        )
        expect(applyConfirmationProblem(PLAN, PLAN.planHash)).toBeNull()
        const broken = {
            ...PLAN,
            errors: [{ file: 'projects/acme/project.yaml', message: 'bad' }],
        }
        expect(applyConfirmationProblem(broken, PLAN.planHash)).toBe(
            CONFIG_REPO_COPY.planHasErrors
        )
        expect(planViewModel(broken).canApply).toBe(false)
    })

    it('validates rollback target commit confirmation and result rendering', () => {
        expect(rollbackConfirmationProblem('abc123', 'abc123')).toBeNull()
        expect(rollbackConfirmationProblem('abc123', '')).toBe(
            CONFIG_REPO_COPY.rollbackConfirmMismatch
        )
        const view = rollbackResultViewModel({
            commit: 'a'.repeat(40),
            planHash: 'p',
            revisionId: null,
            applied: true,
            projects: [],
            appliedAt: null,
            rolledBackTo: 'abc123',
        })
        expect(view.rolledBackTo).toBe('abc123')
        const applied = applyResultViewModel({
            commit: 'a'.repeat(40),
            planHash: 'p',
            revisionId: '11111111-1111-4111-8111-111111111111',
            applied: false,
            projects: [],
            appliedAt: null,
        })
        expect(applied.headline).toBe(CONFIG_REPO_COPY.planApplyIdempotent)
    })
})

describe('config repo publish models', () => {
    it('requires exact preview hash and base commit before publishing', () => {
        expect(publishFormToDraft({ path: ' ', content: 'x' })).toBeNull()
        expect(
            publishFormToDraft({
                path: 'projects/acme/project.yaml',
                content: 'y',
            })
        ).toEqual({ path: 'projects/acme/project.yaml', content: 'y' })

        const view = publishPreviewViewModel(PREVIEW)
        expect(view.canPublish).toBe(true)
        expect(view.previewHash).toBe(PREVIEW.previewHash)
        expect(JSON.stringify(view)).not.toContain('never-rendered')

        expect(
            publishConfirmationProblem(PREVIEW, '', PREVIEW.baseCommit)
        ).toBe(CONFIG_REPO_COPY.publishConfirmMismatch)
        expect(
            publishConfirmationProblem(PREVIEW, PREVIEW.previewHash, 'wrong')
        ).toBe(CONFIG_REPO_COPY.publishConfirmMismatch)
        expect(
            publishConfirmationProblem(
                PREVIEW,
                PREVIEW.previewHash,
                PREVIEW.baseCommit
            )
        ).toBeNull()
        expect(
            publishConfirmationProblem(
                { ...PREVIEW, blockers: ['dirty'], canPublish: false },
                PREVIEW.previewHash,
                PREVIEW.baseCommit
            )
        ).toBe(CONFIG_REPO_COPY.publishBlocked)
    })

    it('renders degraded pull-request honestly and never fabricates PR creation', () => {
        const degraded = publishResultViewModel(PUBLISH_RESULT)
        expect(degraded.degraded).toBe(true)
        expect(degraded.pullRequestCreated).toBe(false)
        expect(degraded.pullRequestLabel).toBe(
            CONFIG_REPO_COPY.publishPrNotCreated
        )
        expect(degraded.degradedMessage).toBe(
            CONFIG_REPO_COPY.publishDegradedCompare
        )
        expect(degraded.compareUrl).toBe(PUBLISH_RESULT.compareUrl)

        const created = publishResultViewModel({
            ...PUBLISH_RESULT,
            pullRequestCreated: true,
            pullRequestUrl: 'https://github.com/acme/config/pull/7',
        })
        expect(created.degraded).toBe(false)
        expect(created.degradedMessage).toBeNull()
        expect(created.pullRequestLabel).toBe(CONFIG_REPO_COPY.publishPrCreated)

        const noCompare = publishResultViewModel({
            ...PUBLISH_RESULT,
            compareUrl: null,
            pullRequestUrl: null,
        })
        expect(noCompare.degradedMessage).toBe(
            CONFIG_REPO_COPY.publishDegradedNoCompare
        )
    })
})

describe('config repo error and auxiliary models', () => {
    it('detects stale plan conflicts and maps typed refusals to copy titles', () => {
        const stale = {
            code: 'CONFLICT',
            status: 409,
            message: 'the plan changed; re-plan and re-approve',
        }
        expect(isStaleConfigRepoConflict(stale)).toBe(true)
        expect(classifyConfigRepoError(stale).kind).toBe('stalePlan')
        expect(errorTitle(stale)).toBe(CONFIG_REPO_COPY.stalePlanTitle)
        expect(
            isStaleConfigRepoConflict({ code: 'FORBIDDEN', status: 403 })
        ).toBe(false)
        expect(errorTitle({ code: 'FORBIDDEN', status: 403 })).toBe(
            CONFIG_REPO_COPY.forbiddenTitle
        )
        expect(errorTitle({ code: 'BAD_GATEWAY', status: 502 })).toBe(
            CONFIG_REPO_COPY.unavailableTitle
        )
        expect(
            classifyConfigRepoError(new Error('plain failure')).message
        ).toBe('plain failure')
    })

    it('views sync, history and managed rows without secrets', () => {
        expect(
            syncViewModel({
                updated: true,
                from: 'a'.repeat(40),
                to: 'b'.repeat(40),
                remoteUrl:
                    'https://x-access-token:secret@github.com/acme/config.git',
            }).remoteUrl
        ).toBe('https://github.com/acme/config.git')
        expect(historyViewModel(undefined)).toEqual([])
        const history = historyViewModel({
            revisions: [
                {
                    id: '11111111-1111-4111-8111-111111111111',
                    commit: 'a'.repeat(40),
                    parents: [],
                    authorName: 'Ada',
                    authorEmail: 'ada@example.test',
                    operation: 'apply',
                    rollbackOf: null,
                    expectedPlanHash: 'p1',
                    actualPlanHash: 'p1',
                    appliedAt: '2026-12-16T10:00:00.000Z',
                    appliedBy: 'user-1',
                },
            ],
        })
        expect(history[0]).toMatchObject({
            commit: 'a'.repeat(40),
            operation: 'apply',
            appliedBy: 'user-1',
        })
        expect(
            managedViewModel({
                resources: [
                    {
                        resource: 'project',
                        name: 'acme',
                        project: 'acme',
                        fields: ['name', 'description'],
                    },
                ],
            })
        ).toEqual([
            {
                resource: 'project',
                name: 'acme',
                project: 'acme',
                fields: 'name, description',
            },
        ])
        expect(managedViewModel(undefined)).toEqual([])
    })
})
