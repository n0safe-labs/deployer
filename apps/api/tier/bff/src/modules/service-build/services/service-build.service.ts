import { Context, Effect } from 'effect'

import type {
    ServiceBuildOverview,
    ServiceBuildOverviewSource,
    ServiceBuildRun,
    ServiceBuildRuns,
    ServiceBuildSaveInput,
    ServiceBuildSaved,
} from '@deployer/bff-contracts'
import { projectContract } from '@deployer/project-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { ProjectsWriteService } from '../../projects/services/projects-write.service'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ScreenReadService } from '../../shared/services/screen-read.service'
import {
    toServiceBuildRun,
    toServiceBuildService,
    toServiceBuildSettings,
    toServiceBuildTrigger,
} from '../service-build.mappers'
import { ServiceBuildClientsPort } from '../service-build.ports'

/**
 * The service build screen: the saved settings, the project's deployment rules and the
 * service's real build/release history.
 *
 * ── WHY THE HISTORY IS A SEPARATE READ ─────────────────────────────────────
 * A dead runtime must not blank the settings form, and a slow deployment page must not
 * delay the save. The screen loads them independently; each names its own failure.
 *
 * ── WHY THE TRIGGERS ARE `notChecked`/`denied` ──────────────────────────────
 * The service row is required (the screen edits it), but deployment rules are a
 * second read. A refused or unreachable project service leaves `triggers` empty and
 * records which kind of failure it was, so the screen never draws "no rules" for a
 * read that did not happen.
 *
 * ── WHY THERE IS NO CACHE PROCEDURE ────────────────────────────────────────
 * The runtime seeds a build cache from earlier images, but its contract exposes neither
 * a cache reading nor a clear operation. The screen says "Not reported" and disables the
 * action instead of pretending a store exists.
 */
class ServiceBuildServiceImpl {
    overview(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* ServiceBuildClientsPort
            const reads = yield* ScreenReadService
            const projects = clients.effectFor('project', projectContract)

            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<ServiceBuildOverviewSource>()
            const rules = yield* attempt(
                outcomes,
                'triggers',
                projects.listDeploymentRules({
                    params: { id: service.projectId },
                })
            )

            const overview: ServiceBuildOverview = {
                service: toServiceBuildService(service),
                build: toServiceBuildSettings(service),
                triggers:
                    rules === null
                        ? []
                        : rules.rules.map(toServiceBuildTrigger),
                notChecked: [...outcomes.notChecked].sort(),
                denied: [...outcomes.denied].sort(),
            }
            return overview
        })
    }

    runs(serviceId: string, limit: number, cursor?: string) {
        return Effect.gen(function* () {
            const clients = yield* ServiceBuildClientsPort
            const deployments = clients.effectFor(
                'runtime',
                deploymentContract
            )
            const page = yield* deployments.list({
                query: {
                    limit,
                    offset: 0,
                    ...(cursor === undefined ? {} : { cursor }),
                    filter: {
                        serviceId: {
                            operator: 'eq' as const,
                            value: serviceId,
                        },
                    },
                },
            })
            const runs: ServiceBuildRun[] = page.data.map(toServiceBuildRun)
            return {
                runs,
                nextCursor: page.meta.nextCursor ?? null,
            } satisfies ServiceBuildRuns
        })
    }

    save(serviceId: string, input: ServiceBuildSaveInput) {
        return Effect.gen(function* () {
            const writes = yield* ProjectsWriteService

            // Only the keys the screen actually edited are sent. The project owner
            // merges them over the stored object and validates the result against the
            // provider/builder catalog.
            const providerConfig: Record<string, unknown> = {}
            if (input.rootDirectory !== undefined) {
                const root = input.rootDirectory.trim()
                providerConfig.rootPath = root === '' ? '.' : root
            }
            if (input.dockerfilePath !== undefined) {
                providerConfig.dockerfilePath = input.dockerfilePath.trim()
            }
            if (input.watchPaths !== undefined) {
                providerConfig.watchPaths = input.watchPaths
                    .map((path) => path.trim())
                    .filter(Boolean)
            }
            if (input.autoDeploy !== undefined) {
                providerConfig.autoSyncEnabled = input.autoDeploy
            }

            const ack = yield* writes.updateService(serviceId, {
                ...(Object.keys(providerConfig).length === 0
                    ? {}
                    : { providerConfig }),
                ...(input.buildArgs === undefined
                    ? {}
                    : { builderConfig: { buildArgs: input.buildArgs } }),
            })
            const saved: ServiceBuildSaved = {
                saved: ack.ok,
                message: ack.message,
            }
            return saved
        })
    }
}

export type ServiceBuildServiceShape = ServiceBuildServiceImpl

export class ServiceBuildService extends Context.Service<
    ServiceBuildService,
    ServiceBuildServiceShape
>()('bff/ServiceBuildService') {
    static readonly live = ServiceBuildServiceImpl
}
