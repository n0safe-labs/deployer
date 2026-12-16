import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Stream } from 'effect'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { standardErrorOptions } from '@deployer/orpc-utils'
import { dockerContract } from '@deployer/runtime-contracts'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeNotFound } from '../../../core/runtime.errors'

import { DockerCatalog } from '../catalog/docker-catalog'
import { DockerCleanup } from '../domains/cleanup/docker-cleanup/docker-cleanup.service'
import { DockerContainerResolution } from '../domains/containers/orchestration/docker-container-resolution/docker-container-resolution'
import { DockerContainersOrchestratorService } from '../domains/containers/orchestration/docker-containers-orchestrator.service'
import { DockerContainers } from '../domains/containers/orchestration/docker-containers/docker-containers.service'
import { ContainerTenancy } from '../domains/containers/runtime/container-tenancy/container-tenancy'
import { DockerEntityOrchestratorService } from '../domains/entity/orchestration/docker-entity-orchestrator.service'
import { DockerEntity } from '../domains/entity/orchestration/docker-entity.service'
import { DockerImages } from '../domains/images/orchestration/docker-images.service'
import { DockerImageSecurityScanService } from '../domains/images/security/docker-image-security-scan.service'
import { DockerRuntimeActivity } from '../domains/runtime/orchestration/docker-runtime-activity.service'
import { DockerRuntimeOrchestratorService } from '../domains/runtime/orchestration/docker-runtime-orchestrator.service'

import { Container } from './docker.resources'

/** The contracts carry dates as strings; the handlers answer with `Date`, as oRPC expects. */
const timestampOf = (value: string | Date): Date =>
    value instanceof Date ? value : new Date(value)

/** Container mutation is an operational act: a viewer keeps the reads, never the controls. */
const DOCKER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class DockerController {
    @Implement(dockerContract.containers.list)
    listContainers() {
        return procedure(dockerContract.containers.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const resolution = yield* DockerContainerResolution
                return yield* resolution.listContainers(input.query)
            })
    }

    @Implement(dockerContract.containers.grouped)
    listContainersGrouped() {
        return procedure(dockerContract.containers.grouped)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const resolution = yield* DockerContainerResolution
                return yield* resolution.listContainersGrouped(input.query)
            })
    }

    @Implement(dockerContract.containers.linked)
    listContainersLinked() {
        return procedure(dockerContract.containers.linked)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const containers = yield* DockerContainers
                return yield* containers.listLinked(
                    input.query,
                    context.auth.user.role ?? null
                )
            })
    }

    @Implement(dockerContract.containers.inspect)
    inspectContainer() {
        return procedure(dockerContract.containers.inspect)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.query.containerId,
                    actor: context.auth.user,
                    level: 'read',
                })
                const resolution = yield* DockerContainerResolution
                return yield* resolution.inspectContainer(
                    input.query.containerId
                )
            })
    }

    @Implement(dockerContract.containers.actions.run)
    runContainerAction() {
        return procedure(dockerContract.containers.actions.run)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })
                const containers = yield* DockerContainers
                const ack = yield* containers.runAction(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.images.inspect)
    inspectImage() {
        return procedure(dockerContract.images.inspect)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const images = yield* DockerImages
                return yield* images.inspect(input.query)
            })
    }

    @Implement(dockerContract.containers.streams.inspect)
    streamInspectContainer() {
        return procedure(dockerContract.containers.streams.inspect)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const runtime = yield* DockerRuntimeOrchestratorService
                return runtime.streamContainerInspect(input.query)
            })
    }

    @Implement(dockerContract.containers.streams.logs)
    streamContainerLogs() {
        return procedure(dockerContract.containers.streams.logs)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainersOrchestratorService
                return containers.streamContainerLogs(input.query)
            })
    }

    @Implement(dockerContract.containers.logs.list)
    listContainerLogs() {
        return procedure(dockerContract.containers.logs.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainers
                const snapshot = yield* containers.listLogs(input.query)
                return {
                    ...snapshot,
                    generatedAt: timestampOf(snapshot.generatedAt),
                }
            })
    }

    @Implement(dockerContract.containers.processes.list)
    listContainerProcesses() {
        return procedure(dockerContract.containers.processes.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainers
                const snapshot = yield* containers.listProcesses(input.query)
                return {
                    ...snapshot,
                    generatedAt: timestampOf(snapshot.generatedAt),
                }
            })
    }

    @Implement(dockerContract.containers.processes.signal)
    signalContainerProcess() {
        return procedure(dockerContract.containers.processes.signal)
            .use(requireAuth())
            .use(accessRequired(Container.can('exec')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })
                const containers = yield* DockerContainers
                const ack = yield* containers.signalProcess(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.metricsHistory)
    containerMetricsHistory() {
        return procedure(dockerContract.containers.metricsHistory)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.query.containerId,
                    actor: context.auth.user,
                    level: 'read',
                })
                const containers = yield* DockerContainers
                return yield* containers.metricsHistory(input.query)
            })
    }

    @Implement(dockerContract.containers.streams.processes)
    streamContainerProcesses() {
        return procedure(dockerContract.containers.streams.processes)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainersOrchestratorService
                return containers.streamContainerProcesses(input.query).pipe(
                    // `Stream.map` is the RxJS `map` here: one projection per emitted
                    // snapshot, with the timestamp normalised to a `Date`.
                    Stream.map((snapshot) => ({
                        ...snapshot,
                        generatedAt: timestampOf(snapshot.generatedAt),
                    }))
                )
            })
    }

    @Implement(dockerContract.containers.streams.processLogs)
    streamContainerProcessLogs() {
        return procedure(dockerContract.containers.streams.processLogs)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainersOrchestratorService
                return containers.streamContainerProcessLogs(input.query)
            })
    }

    @Implement(dockerContract.containers.filesystem.list)
    listContainerFiles() {
        return procedure(dockerContract.containers.filesystem.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.query.containerId,
                    actor: context.auth.user,
                    level: 'read',
                })
                const containers = yield* DockerContainers
                const listing = yield* containers.listFiles(input.query)
                return {
                    ...listing,
                    generatedAt: timestampOf(listing.generatedAt),
                }
            })
    }

    @Implement(dockerContract.containers.filesystem.read)
    readContainerFile() {
        return procedure(dockerContract.containers.filesystem.read)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.query.containerId,
                    actor: context.auth.user,
                    level: 'read',
                })
                const containers = yield* DockerContainers
                const file = yield* containers.readFile(input.query)
                return {
                    ...file,
                    generatedAt: timestampOf(file.generatedAt),
                }
            })
    }

    @Implement(dockerContract.containers.filesystem.write)
    writeContainerFile() {
        return procedure(dockerContract.containers.filesystem.write)
            .use(requireAuth())
            .use(accessRequired(Container.can('files:write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })
                const containers = yield* DockerContainers
                const ack = yield* containers.writeFile(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.filesystem.deletePath)
    deleteContainerPath() {
        return procedure(dockerContract.containers.filesystem.deletePath)
            .use(requireAuth())
            .use(accessRequired(Container.can('files:write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })
                const containers = yield* DockerContainers
                const ack = yield* containers.deletePath(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.filesystem.renamePath)
    renameContainerPath() {
        return procedure(dockerContract.containers.filesystem.renamePath)
            .use(requireAuth())
            .use(accessRequired(Container.can('files:write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })
                const containers = yield* DockerContainers
                const ack = yield* containers.renamePath(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.filesystem.createDirectory)
    createContainerDirectory() {
        return procedure(dockerContract.containers.filesystem.createDirectory)
            .use(requireAuth())
            .use(accessRequired(Container.can('files:write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })
                const containers = yield* DockerContainers
                const ack = yield* containers.createDirectory(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.terminal.open)
    openContainerTerminalSession() {
        return procedure(dockerContract.containers.terminal.open)
            .use(requireAuth())
            .use(accessRequired(Container.can('exec')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                // A shell in a container is a shell next to production data: whoever lacks `container:exec` needs an approval
                // for THIS container, consumed before the session opens.
                const approvals = yield* ApprovalGuard
                yield* approvals.require(
                    context.auth.user.id,
                    'container:exec',
                    'container.exec',
                    [input.containerId]
                )

                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.containerId,
                    actor: context.auth.user,
                    level: 'write',
                })

                const containers = yield* DockerContainers
                const session = yield* containers.openTerminal(input)
                return {
                    status: 201,
                    body: {
                        ...session,
                        openedAt: timestampOf(session.openedAt),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.terminal.stream)
    streamContainerTerminalSession() {
        return procedure(dockerContract.containers.terminal.stream)
            .use(requireAuth())
            .use(accessRequired(Container.can('exec')))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainersOrchestratorService
                return containers.streamContainerTerminalSession(input.query)
            })
    }

    @Implement(dockerContract.containers.terminal.sendInput)
    sendContainerTerminalInput() {
        return procedure(dockerContract.containers.terminal.sendInput)
            .use(requireAuth())
            .use(accessRequired(Container.can('exec')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainers
                const ack = yield* containers.sendTerminalInput(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.terminal.resize)
    resizeContainerTerminalSession() {
        return procedure(dockerContract.containers.terminal.resize)
            .use(requireAuth())
            .use(accessRequired(Container.can('exec')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainers
                const ack = yield* containers.resizeTerminal(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.containers.terminal.sessions)
    listContainerTerminalSessions() {
        return procedure(dockerContract.containers.terminal.sessions)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: input.query.containerId,
                    actor: context.auth.user,
                    level: 'read',
                })
                const containers = yield* DockerContainers
                return yield* containers.terminalSessions(input.query)
            })
    }

    @Implement(dockerContract.containers.terminal.history)
    readContainerTerminalHistory() {
        return procedure(dockerContract.containers.terminal.history)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, context }) {
                const containers = yield* DockerContainers
                const session = yield* containers.getTerminalSession(
                    input.query.sessionId
                )
                if (session === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Terminal session '${input.query.sessionId}' not found`,
                        })
                    )
                }
                const tenancy = yield* ContainerTenancy
                yield* tenancy.assertAccess({
                    containerId: session.containerId,
                    actor: context.auth.user,
                    level: 'read',
                })
                return yield* containers.terminalHistory(input.query)
            })
    }

    @Implement(dockerContract.containers.terminal.close)
    closeContainerTerminalSession() {
        return procedure(dockerContract.containers.terminal.close)
            .use(requireAuth())
            .use(accessRequired(Container.can('exec')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const containers = yield* DockerContainers
                const ack = yield* containers.closeTerminal(input)
                return {
                    status: 201,
                    body: {
                        ...ack,
                        timestamp: timestampOf(ack.timestamp),
                    },
                }
            })
    }

    @Implement(dockerContract.images.streams.inspect)
    streamInspectImage() {
        return procedure(dockerContract.images.streams.inspect)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const images = yield* DockerImages
                return yield* images.streamInspect(input.query)
            })
    }

    @Implement(dockerContract.images.security.scanning.stream)
    streamImageSecurityScan() {
        return procedure(dockerContract.images.security.scanning.stream)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const scans = yield* DockerImageSecurityScanService
                return yield* scans.streamImageSecurityScan(input.query)
            })
    }

    @Implement(dockerContract.images.security.scanning.history)
    listImageSecurityScanHistory() {
        return procedure(dockerContract.images.security.scanning.history)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const scans = yield* DockerImageSecurityScanService
                return yield* scans.history(input.query)
            })
    }

    @Implement(dockerContract.images.list)
    listImages() {
        return procedure(dockerContract.images.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const images = yield* DockerImages
                return yield* images.list(input.query)
            })
    }

    @Implement(dockerContract.networks.list)
    listNetworks() {
        return procedure(dockerContract.networks.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const catalog = yield* DockerCatalog
                return yield* catalog.listNetworks(input.query)
            })
    }

    @Implement(dockerContract.volumes.list)
    listVolumes() {
        return procedure(dockerContract.volumes.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const catalog = yield* DockerCatalog
                return yield* catalog.listVolumes(input.query)
            })
    }

    @Implement(dockerContract.runtime.snapshot)
    runtimeSnapshot() {
        return procedure(dockerContract.runtime.snapshot)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* () {
                const activity = yield* DockerRuntimeActivity
                return yield* activity.snapshot()
            })
    }

    @Implement(dockerContract.runtime.stream)
    stream() {
        return procedure(dockerContract.runtime.stream)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const runtime = yield* DockerRuntimeOrchestratorService
                return runtime.stream(input.query)
            })
    }

    @Implement(dockerContract.runtime.activity.list)
    runtimeActivityList() {
        return procedure(dockerContract.runtime.activity.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const activity = yield* DockerRuntimeActivity
                return yield* activity.list(input.query)
            })
    }

    @Implement(dockerContract.runtime.activity.detail)
    runtimeActivityDetail() {
        return procedure(dockerContract.runtime.activity.detail)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const activity = yield* DockerRuntimeActivity
                return yield* activity.getById(input.query)
            })
    }

    @Implement(dockerContract.runtime.activityStream)
    runtimeActivityStream() {
        return procedure(dockerContract.runtime.activityStream)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const runtime = yield* DockerRuntimeOrchestratorService
                return runtime.streamRuntimeActivities(input.query ?? {})
            })
    }

    // ---------------------------------------------------------------------------
    // docker.entity — unified live in-memory store for all entity kinds
    // ---------------------------------------------------------------------------

    @Implement(dockerContract.entity.list)
    entityList() {
        return procedure(dockerContract.entity.list)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, errors }) {
                const entities = yield* DockerEntity
                switch (input.kind) {
                    case 'container':
                        return yield* entities.listContainers(input)
                    case 'image':
                        return yield* entities.listImages(input)
                    case 'network':
                        return yield* entities.listNetworks(input)
                    case 'volume':
                        return yield* entities.listVolumes(input)
                    default:
                        return yield* Effect.fail(
                            errors.BAD_REQUEST(
                                standardErrorOptions(
                                    'validation',
                                    `Unsupported entity kind: ${String(input.kind)}`
                                )
                            )
                        )
                }
            })
    }

    @Implement(dockerContract.entity.inspect)
    entityInspect() {
        return procedure(dockerContract.entity.inspect)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input, errors }) {
                const entities = yield* DockerEntity
                switch (input.kind) {
                    case 'container':
                        return yield* entities.inspectContainer(input)
                    case 'image':
                        return yield* entities.inspectImage(input)
                    case 'network':
                        return yield* entities.inspectNetwork(input)
                    case 'volume':
                        return yield* entities.inspectVolume(input)
                    default:
                        return yield* Effect.fail(
                            errors.BAD_REQUEST(
                                standardErrorOptions(
                                    'validation',
                                    `Unsupported entity kind: ${String(input.kind)}`
                                )
                            )
                        )
                }
            })
    }

    @Implement(dockerContract.entity.stream)
    entityStream() {
        return procedure(dockerContract.entity.stream)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const entities = yield* DockerEntityOrchestratorService
                return entities.streamEntities(input.query ?? {})
            })
    }

    // ---------------------------------------------------------------------------
    // docker.cleanup — policy, manual trigger and execution history (FEAT-051)
    // ---------------------------------------------------------------------------

    @Implement(dockerContract.cleanup.policy)
    cleanupPolicy() {
        return procedure(dockerContract.cleanup.policy)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* () {
                const cleanup = yield* DockerCleanup
                return yield* cleanup.getPolicy()
            })
    }

    @Implement(dockerContract.cleanup.updatePolicy)
    updateCleanupPolicy() {
        return procedure(dockerContract.cleanup.updatePolicy)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const cleanup = yield* DockerCleanup
                return yield* cleanup.updatePolicy(input, context.auth.user.id)
            })
    }

    @Implement(dockerContract.cleanup.status)
    cleanupStatus() {
        return procedure(dockerContract.cleanup.status)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* () {
                const cleanup = yield* DockerCleanup
                return yield* cleanup.status()
            })
    }

    @Implement(dockerContract.cleanup.run)
    runCleanup() {
        return procedure(dockerContract.cleanup.run)
            .use(requireAuth())
            .use(accessRequired(Container.can('write')))
            .use(requirePlatformRole(DOCKER_OPERATOR_ROLES))
            .effect(function* ({ input, context }) {
                const cleanup = yield* DockerCleanup
                return yield* cleanup.run('manual', {
                    dryRun: input.dryRun,
                    actorId: context.auth.user.id,
                })
            })
    }

    @Implement(dockerContract.cleanup.runs)
    cleanupRuns() {
        return procedure(dockerContract.cleanup.runs)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanup
                return {
                    items: yield* cleanup.listRuns(input.query.limit),
                    nextCursor: null,
                }
            })
    }

    @Implement(dockerContract.cleanup.runDetail)
    cleanupRunDetail() {
        return procedure(dockerContract.cleanup.runDetail)
            .use(requireAuth())
            .use(accessRequired(Container.can('read')))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanup
                return yield* cleanup.getRun(input.params.id)
            })
    }
}
