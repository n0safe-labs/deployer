import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { DockerError } from '@deployer/docker'
import { NodeConfigRepository } from '@deployer/node-state'
import type { LocalDatabaseError } from '@deployer/node-state'
import { deriveNodeState, exitCodeForState } from '@deployer/shared/server'
import type { NodeState } from '@deployer/shared/server'

import { OrchestratorClient } from '../../local/clients/orchestrator-client'
import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { CLI_PROTOCOL_VERSION, CLI_VERSION } from '../../runtime/version'

import type {
    DeployerEnvironment,
    ImageSource,
} from '../../runtime/config/config'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

export type StatusReport = {
    readonly state: NodeState
    readonly node: {
        readonly id: string | null
        readonly configuredAt: string | null
    }
    readonly mode: DeployerEnvironment
    readonly imageSource: ImageSource
    readonly owner: 'swarm' | 'compose' | 'native'
    readonly setup: {
        readonly transport: 'hosted' | 'local'
        readonly phase: string
    }
    readonly versions: {
        readonly deployment: string | null
        readonly cli: string
        readonly protocol: number
    }
    readonly docker: {
        readonly reachable: boolean
        readonly version: string | null
    }
    readonly services: readonly {
        readonly name: string
        readonly engineName: string
        readonly health: string
    }[]
    readonly artifacts: readonly unknown[]
}

export type StatusCommandServiceShape = {
    readonly run: (input: {
        readonly wide: boolean
    }) => Effect.Effect<
        CommandResult<StatusReport>,
        LocalDatabaseError | DockerError,
        | NodeConfigRepository
        | DockerEngine
        | OrchestratorClient
        | DeploymentMode
    >
}

class StatusCommandServiceImpl implements StatusCommandServiceShape {
    run(input: {
        readonly wide: boolean
    }): ReturnType<StatusCommandServiceShape['run']> {
        return Effect.gen(function* () {
            const repository = yield* NodeConfigRepository
            const docker = yield* DockerEngine
            const orchestrator = yield* OrchestratorClient
            const mode = yield* DeploymentMode

            const row = yield* repository.find()
            const dockerInfo = yield* docker
                .info()
                .pipe(Effect.catchCause(() => Effect.succeed(null)))
            const orchestratorStatus = yield* orchestrator.status()
            const orchestratorServices =
                orchestratorStatus === null
                    ? null
                    : yield* orchestrator.services()

            const platform =
                orchestratorStatus === null
                    ? null
                    : orchestratorStatus.phase === 'failed'
                      ? 'degraded'
                      : 'healthy'
            const verdict = deriveNodeState({
                setupState: row?.setupState ?? null,
                platform,
            })
            const owner =
                orchestratorStatus?.mode ??
                (row?.swarmConfig !== null && row?.swarmConfig !== undefined
                    ? 'swarm'
                    : 'compose')
            const services =
                orchestratorServices?.services.map((service) => {
                    const healthy =
                        service.processes.length > 0 &&
                        service.processes.every(
                            (process) => process.health === 'healthy'
                        )
                    return {
                        name: service.name,
                        engineName: service.engineName,
                        health: healthy ? 'healthy' : 'unhealthy',
                    }
                }) ?? []

            const report: StatusReport = {
                state: verdict.state,
                node: {
                    id: row?.nodeId ?? null,
                    configuredAt: row?.configuredAt ?? null,
                },
                mode: mode.environment,
                imageSource: mode.imageSource,
                owner,
                setup: {
                    transport:
                        mode.environment === 'production' ? 'hosted' : 'local',
                    phase:
                        orchestratorStatus?.phase ??
                        row?.setupState ??
                        'not_started',
                },
                versions: {
                    deployment:
                        row?.upgradedAtVersion ??
                        row?.deployerVersion ??
                        mode.report().releaseVersion ??
                        null,
                    cli: CLI_VERSION,
                    protocol: CLI_PROTOCOL_VERSION,
                },
                docker: {
                    reachable: dockerInfo !== null,
                    version: dockerInfo?.ServerVersion ?? null,
                },
                services,
                artifacts: [],
            }

            return {
                data: report,
                human: renderStatus(report, input.wide),
                exitCode: statusExitCode(verdict.state),
            }
        }).pipe(Effect.withSpan('cli.status'))
    }
}

function statusExitCode(state: NodeState): 0 | 3 | 4 | 5 {
    const code = exitCodeForState(state)
    return code === 3 || code === 4 || code === 5 ? code : 0
}

function renderStatus(report: StatusReport, wide: boolean): string {
    const lines = [
        `Node: ${report.state}`,
        `Mode: ${report.mode} · images ${report.imageSource}`,
        `Owner: ${report.owner}`,
        `Setup: ${report.setup.transport} · ${report.setup.phase}`,
        `Docker: ${report.docker.reachable ? `reachable${report.docker.version === null ? '' : ` (${report.docker.version})`}` : 'unreachable'}`,
        `Versions: cli ${report.versions.cli} · protocol ${String(report.versions.protocol)}${report.versions.deployment === null ? '' : ` · deployment ${report.versions.deployment}`}`,
    ]
    if (report.node.id !== null) {
        lines.push(
            `Node id: ${report.node.id}${report.node.configuredAt === null ? '' : ` · configured ${report.node.configuredAt}`}`
        )
    }
    if (wide && report.services.length > 0) {
        lines.push('Services:')
        for (const service of report.services) {
            lines.push(
                `  ${service.name} (${service.engineName}): ${service.health}`
            )
        }
    }
    return lines.join('\n')
}

export class StatusCommandService extends Context.Service<
    StatusCommandService,
    StatusCommandServiceShape
>()('cli/commands/StatusCommandService') {
    static readonly live = StatusCommandServiceImpl
}
