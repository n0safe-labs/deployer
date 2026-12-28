import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { githubDeploymentRules } from '@deployer/schema/global/fleet/github-provider'

import { FleetDb } from '@/core/database/fleet-db'

import { GithubDeploymentRulesInternalController } from './github-deployment-rules.internal.controller'

// The signed-actor check is the shared middleware's concern; here it lets the
// call through so the rest of the chain (validation, access declaration, the
// Effect handler) runs for real.
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async () => {
        const { os } = await import('@orpc/server')
        const passThrough = () => os.$context().middleware(({ next }) => next())
        return { requireSystemActor: passThrough }
    }
)

const PROJECT_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'

type InsertCall = {
    table: unknown
    rows?: unknown
    returning?: unknown
}

function makeFakeFleetDb() {
    const inserts: InsertCall[] = []
    const handle = {
        insert(table: unknown) {
            const call: InsertCall = { table }
            inserts.push(call)
            const query = {
                values(rows: unknown) {
                    call.rows = rows
                    return query
                },
                returning(selection: unknown) {
                    call.returning = selection
                    return Effect.succeed(
                        (call.rows as unknown[]).map((_, index) => ({
                            id: `rule-${String(index + 1)}`,
                        }))
                    )
                },
            }
            return query
        },
    }
    const transaction = vi.fn(
        <A, E, R>(run: (tx: unknown) => Effect.Effect<A, E, R>) =>
            Effect.suspend(() => run(handle))
    )
    const database = { db: { transaction } }
    return {
        db: database,
        inserts,
        transaction,
    }
}

const rules = [
    {
        name: 'production',
        description: 'Deploy main to production',
        priority: 10,
        isActive: true,
        event: 'push',
        branchPattern: 'main',
        tagPattern: null,
        pathConditions: {
            include: ['apps/**'],
            exclude: ['docs/**'],
            requireAll: true,
        },
        customCondition: 'branch === "main"',
        action: 'deploy',
        deploymentStrategy: 'blue-green',
        customStrategyScript: 'echo deploy',
        bypassCache: true,
    },
    {
        name: 'release tags',
        description: null,
        priority: 0,
        isActive: false,
        event: 'tag',
        branchPattern: null,
        tagPattern: 'v*',
        pathConditions: null,
        customCondition: null,
        action: 'skip',
        deploymentStrategy: null,
        customStrategyScript: null,
        bypassCache: false,
    },
] as const

describe('GithubDeploymentRulesInternalController', () => {
    let fake: ReturnType<typeof makeFakeFleetDb>
    let context: { 'effect/context': Context.Context<FleetDb> }
    const controller = new GithubDeploymentRulesInternalController()

    beforeEach(() => {
        vi.clearAllMocks()
        fake = makeFakeFleetDb()
        context = effectContext(
            Context.empty().pipe(Context.add(FleetDb, fake.db as never))
        )
    })

    function call<TOutput>(input: unknown) {
        return callProcedure<TOutput>(
            controller.importDeploymentRules(),
            input,
            context
        )
    }

    it('imports all rules for the project in one insert inside one transaction', async () => {
        const result = await call<{ imported: number }>({
            projectId: PROJECT_ID,
            rules,
        })

        expect(result).toEqual({ imported: rules.length })
        expect(fake.transaction).toHaveBeenCalledTimes(1)
        expect(fake.inserts).toHaveLength(1)
        expect(fake.inserts[0]?.table).toBe(githubDeploymentRules)
        expect(fake.inserts[0]?.returning).toEqual({
            id: githubDeploymentRules.id,
        })
        expect(fake.inserts[0]?.rows).toEqual(
            rules.map((rule) => ({
                projectId: PROJECT_ID,
                name: rule.name,
                description: rule.description,
                priority: rule.priority,
                isActive: rule.isActive,
                event: rule.event,
                branchPattern: rule.branchPattern,
                tagPattern: rule.tagPattern,
                pathConditions: rule.pathConditions,
                customCondition: rule.customCondition,
                action: rule.action,
                deploymentStrategy: rule.deploymentStrategy,
                customStrategyScript: rule.customStrategyScript,
                bypassCache: rule.bypassCache,
            }))
        )
    })
})
