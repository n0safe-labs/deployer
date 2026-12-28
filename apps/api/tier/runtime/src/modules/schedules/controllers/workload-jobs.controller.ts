import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeWorkloadContract,
    type RuntimeWorkloadJobRun,
    type RuntimeWorkloadJobSchedule,
} from '@deployer/runtime-contracts'
import { requireWorkloadScope } from '@deployer/shared/core/modules/workload-auth/index'

import { AppJobsService } from '../services/app-job/app-job.service'
import { ServiceScheduleService } from '../services/service-schedule/service-schedule.service'

import type {
    ServiceScheduleRunView,
    ServiceScheduleView,
} from '../services/service-schedule/service-schedule.service'

/**
 * A workload's view of its service's scheduled jobs and durable app jobs.
 *
 * ── SDK-26 ──────────────────────────────────────────────────────────────────
 * Reads (`jobs.list`, `jobs.listRuns`) require `jobs.read`; durable enqueue and
 * polling (`jobEnqueue`, `jobGet`) require the explicit `jobs.run`
 * scope. The signed workload token decides the service (`jobs.read`/`jobs.run`);
 * query and params can only name one of that service's rows. Step environment
 * values, container env and captured output are deliberately stripped from the
 * wire shape; job schedule create/edit/pause/run writes stay on the
 * session-authenticated schedule routes.
 */
const SCOPE_REASON =
    'the signed workload token is verified with the jobs.read scope and the schedules service bounds every read to the token service'
const ENQUEUE_SCOPE_REASON =
    'the signed workload token is verified with the jobs.run scope and the app jobs service bounds enqueue, idempotency keys, quota and polling to the token service'

function toWorkloadJobSchedule(
    view: ServiceScheduleView
): RuntimeWorkloadJobSchedule {
    return {
        id: view.id,
        serviceId: view.serviceId,
        name: view.name,
        enabled: view.enabled,
        kind: view.kind,
        expression: view.expression,
        timezone: view.timezone,
        overlap: view.overlap,
        command: view.command,
        steps:
            view.steps === null
                ? null
                : view.steps.map((step) => ({
                      name: step.name,
                      image: step.image ?? null,
                      command: step.command ?? null,
                      timeoutSeconds: step.timeoutSeconds ?? null,
                  })),
        retries: view.retries,
        pausedAt: view.pausedAt,
        pausedBy: view.pausedBy,
        missedRunPolicy: view.missedRunPolicy,
        retryBackoffSeconds: view.retryBackoffSeconds,
        timeoutSeconds: view.timeoutSeconds,
        ttlSeconds: view.ttlSeconds,
        rowVersion: view.rowVersion,
        refusal: view.refusal,
        nextRunAt: view.nextRunAt,
        createdAt: view.createdAt,
        updatedAt: view.updatedAt,
    }
}

function toWorkloadJobRun(view: ServiceScheduleRunView): RuntimeWorkloadJobRun {
    return {
        id: view.id,
        scheduleId: view.scheduleId,
        status: view.status,
        trigger: view.trigger,
        actor: view.actor,
        scheduledFor: view.scheduledFor,
        attempt: view.attempt,
        hasLogs: view.hasLogs,
        startedAt: view.startedAt,
        finishedAt: view.finishedAt,
        exitCode: view.exitCode,
        containerId: view.containerId,
        error: view.error,
        createdAt: view.createdAt,
    }
}

@Controller()
export class WorkloadJobsController {
    @Implement(runtimeWorkloadContract.jobs)
    jobs() {
        return procedure(runtimeWorkloadContract.jobs)
            .use(requireWorkloadScope('jobs.read'))
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ context }) {
                const schedules = yield* ServiceScheduleService
                const rows = yield* schedules.listForWorkload(
                    context.workload.serviceId
                )
                return { jobs: rows.map(toWorkloadJobSchedule) }
            })
    }

    @Implement(runtimeWorkloadContract.jobRuns)
    jobRuns() {
        return procedure(runtimeWorkloadContract.jobRuns)
            .use(requireWorkloadScope('jobs.read'))
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                const runs = yield* schedules.listRunsForWorkload({
                    serviceId: context.workload.serviceId,
                    scheduleId: input.params.id,
                    limit: input.query.limit,
                })
                return { runs: runs.map(toWorkloadJobRun) }
            })
    }

    @Implement(runtimeWorkloadContract.jobEnqueue)
    jobEnqueue() {
        return procedure(runtimeWorkloadContract.jobEnqueue)
            .use(requireWorkloadScope('jobs.run'))
            .use(accessDelegated(ENQUEUE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const jobs = yield* AppJobsService
                const projectId = context.workload.projectId
                return yield* jobs.enqueueForWorkload({
                    serviceId: context.workload.serviceId,
                    projectId: projectId.trim() === '' ? null : projectId,
                    deploymentId: context.workload.deploymentId,
                    body: input,
                })
            })
    }

    @Implement(runtimeWorkloadContract.jobGet)
    jobGet() {
        return procedure(runtimeWorkloadContract.jobGet)
            .use(requireWorkloadScope('jobs.run'))
            .use(accessDelegated(ENQUEUE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const jobs = yield* AppJobsService
                return yield* jobs.getForWorkload({
                    serviceId: context.workload.serviceId,
                    id: input.params.id,
                })
            })
    }
}
