import { describe, expect, it } from 'vitest'

import {
    buildPreviewRunPlan,
    type PreviewDependencyEdge,
} from './preview-run-plan'

/**
 * PROJ-070: the plan a pull request executes.
 *
 * `shared`/`staging` REUSE what the project already runs — linked, never created,
 * and terminal: a service the preview does not deploy does not bring its own
 * dependencies either. `isolated`/`ephemeral` are created (and torn down) by the
 * run, so their edges are part of the graph. These cases pin that split, because
 * getting it wrong creates resources nobody uses.
 */
const PROJECT = '11111111-1111-4111-8111-111111111111'

const edge = (
    serviceId: string,
    dependsOnServiceId: string,
    mode: PreviewDependencyEdge['targetConfig']['mode'],
    targetConfig: Partial<PreviewDependencyEdge['targetConfig']> = {}
): PreviewDependencyEdge => ({
    serviceId,
    dependsOnServiceId,
    isRequired: true,
    dependsOnProjectId: PROJECT,
    targetConfig: {
        mode,
        link: {},
        seed: 'none',
        ...targetConfig,
    },
})

const planFor = (edges: readonly PreviewDependencyEdge[]) => {
    const outcome = buildPreviewRunPlan({
        rootServiceId: 'web',
        projectId: PROJECT,
        edges,
    })
    if (outcome.plan === null) throw new Error(outcome.reason)
    return outcome.plan
}

const modes = (plan: ReturnType<typeof planFor>) =>
    Object.fromEntries(
        plan.dependencies.map((dependency) => [
            dependency.key,
            dependency.mode,
        ])
    )

describe('buildPreviewRunPlan — dependency modes', () => {
    it('treats a shared hop as a reused resource and never expands its subtree', () => {
        const plan = planFor([
            // web → api(reused) → db(isolated): the db belongs to the api instance
            // the project already runs, not to this preview.
            edge('web', 'api', 'shared'),
            edge('api', 'db', 'isolated'),
        ])

        expect(modes(plan)).toEqual({ web: 'isolated', api: 'shared' })
        expect(plan.rootKey).toBe('web')
        // The root names what it links; the reused hop is not a deploy target.
        expect(
            plan.dependencies.find((dependency) => dependency.key === 'web')
                ?.dependsOn
        ).toEqual(['api'])
    })

    it('creates an isolated hop and expands its own dependencies', () => {
        const plan = planFor([
            edge('web', 'api', 'isolated'),
            edge('api', 'db', 'isolated'),
        ])

        expect(modes(plan)).toEqual({
            web: 'isolated',
            api: 'isolated',
            db: 'isolated',
        })
        // Ordered dependency-first: db → api → web.
        expect(
            plan.dependencies.find((dependency) => dependency.key === 'api')
                ?.dependsOn
        ).toEqual(['db'])
    })

    it('reuses a staging hop with its declared link and creates nothing', () => {
        const plan = planFor([
            edge('web', 'api', 'staging', {
                link: { API_URL: '${{api.url}}' },
            }),
        ])

        expect(modes(plan)).toEqual({ web: 'isolated', api: 'staging' })
        // The link is carried as a REF: the executor completes it from the target,
        // so no secret or environment value is ever stored in the plan.
        expect(plan.links).toEqual({ api: { API_URL: '${{api.url}}' } })
    })

    it('reuses a shared hop reached through another hop instead of duplicating it', () => {
        const plan = planFor([
            edge('web', 'api', 'isolated'),
            edge('web', 'db', 'shared'),
            edge('api', 'db', 'shared'),
        ])

        expect(modes(plan)).toEqual({
            web: 'isolated',
            api: 'isolated',
            db: 'shared',
        })
        expect(
            plan.dependencies.find((dependency) => dependency.key === 'web')
                ?.dependsOn
        ).toEqual(['api', 'db'])
    })

    it('refuses a hop whose mode differs between two consumers', () => {
        const outcome = buildPreviewRunPlan({
            rootServiceId: 'web',
            projectId: PROJECT,
            edges: [
                edge('web', 'api', 'isolated'),
                edge('api', 'db', 'shared'),
                edge('web', 'db', 'isolated'),
            ],
        })

        expect(outcome.plan).toBeNull()
        expect(outcome.reason).toContain("is 'isolated' for one consumer")
    })

    it('refuses an external hop the stored policy cannot express', () => {
        const outcome = buildPreviewRunPlan({
            rootServiceId: 'web',
            projectId: PROJECT,
            edges: [edge('web', 'api', 'external')],
        })

        expect(outcome.plan).toBeNull()
        expect(outcome.reason).toContain('no externalUrl to link')
    })

    it('refuses a dependency that lives in another project', () => {
        const outcome = buildPreviewRunPlan({
            rootServiceId: 'web',
            projectId: PROJECT,
            edges: [
                {
                    ...edge('web', 'api', 'isolated'),
                    dependsOnProjectId:
                        '22222222-2222-4222-8222-222222222222',
                },
            ],
        })

        expect(outcome.plan).toBeNull()
        expect(outcome.reason).toContain('cannot span projects')
    })

    it('answers a reason — never a partial plan — when the service has no topology', () => {
        const outcome = buildPreviewRunPlan({
            rootServiceId: 'web',
            projectId: PROJECT,
            edges: [],
        })

        expect(outcome.plan).toBeNull()
        expect(outcome.reason).toContain('no dependency topology')
    })
})
