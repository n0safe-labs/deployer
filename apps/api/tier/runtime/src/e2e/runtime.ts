import { Effect } from 'effect'

import {
    createTierE2eRuntime,
    type SharedApiRuntimeOptions,
} from '@deployer/shared/e2e-harness/runtime'

import { DeploymentQueueWorker } from '@/modules/deployment/queue/deployment-queue/deployment-queue.worker.service'

import { seedNodeConfigPlugin } from './support/node-config-seed'

/**
 * The shared e2e harness, bound to THIS service's root module.
 *
 * The harness is app-agnostic: it lives in `shared` and boots whatever module it is given, so it
 * cannot default to `@/app.module` (that specifier only resolves inside an app). Binding it once
 * here means a spec gets the right graph, and exactly one place names which app these e2e tests
 * exercise.
 */
export const {
    getSharedApiRuntimeContext,
    useDescribeSharedApiRuntime,
    createSharedSetupOrpcClient,
    stopSharedApiRuntime,
} = createTierE2eRuntime({
    // The e2e harness composes the API root in-process and relies on the
    // runtime worker providers/loops being present (cancel + queue workflow
    // tests). Worker env is test-only here; production API entrypoints reject
    // worker env and the standalone apps/workers/execution service is the real
    // worker deployment.
    rootModuleLoader: async () => {
        process.env.DEPLOYER_PROCESS_ROLE ??= 'worker'
        process.env.DEPLOYER_WORKER_SCOPE ??= 'execution'
        return (await import('@/app.module')).RuntimeServiceModule
    },
    // The tier boots without `apps/setup` in e2e, so the fixture writes the node row the auth
    // module needs. See `./support/node-config-seed.ts`.
    extendOptions: (options) => ({
        ...options,
        plugins: [...(options.plugins ?? []), seedNodeConfigPlugin],
    }),
})

export type {
    DescribeSharedRuntimeScope,
    SharedApiRuntimeContext,
    SharedApiRuntimeOptions,
} from '@deployer/shared/e2e-harness/runtime'

/**
 * Boot the app with `DeploymentQueueWorker` made inert.
 *
 * ── WHY A SUITE WOULD WANT THIS ─────────────────────────────────────────────
 * The worker subscribes to `onJobQueued()` and CLAIMS + EXECUTES any job carrying
 * a `deploymentId`, on the same tick it is enqueued. A suite that asserts the
 * enqueued job's shape and then drives its lifecycle itself (claim → heartbeat →
 * complete) is racing the worker for the job: whichever claims first wins, and the
 * loser sees a job that is already `claimed`.
 *
 * That race is why `triggers an upload deployment and drives its queue job to
 * completion` failed with `Expected a queued deploy job` while the job was present
 * as `claimed`. The suite is asserting the CONTRACT between the domain and its
 * worker — the payload the worker will consume — so it must own the queue, and the
 * worker must not run.
 *
 * ── WHY THIS IS A NO-OP AND NOT A DELETION ──────────────────────────────────
 * The worker is a real provider in the real graph; removing it would make the
 * suite boot a graph that ships nowhere. Overriding it with an inert double keeps
 * the graph intact and states exactly what is being taken out of the picture.
 */
export function withDeploymentQueueWorkerDisabled(
    options: SharedApiRuntimeOptions = {}
): SharedApiRuntimeOptions {
    return {
        ...options,
        nest: {
            ...options.nest,
            onModuleBuilder: async (context) => {
                context.moduleBuilder
                    .overrideProvider(DeploymentQueueWorker)
                    .useValue({
                        onModuleInit: () => Effect.void,
                        onModuleDestroy: () => Effect.void,
                        processQueueJob: () => Effect.void,
                        cancelRunningJob: () => Effect.succeed(false),
                    })
                await options.nest?.onModuleBuilder?.(context)
            },
        },
    }
}
