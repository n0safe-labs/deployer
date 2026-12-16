import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ContainersService } from '../services/containers.service'

/**
 * The container detail screen's procedures.
 *
 * Access is delegated for every procedure: the runtime service owns the container, the tenancy
 * check and the approval a shell or a file write needs. The BFF forwards the caller's credentials
 * and re-implements none of those rules.
 */
@Controller()
export class ContainerController {
    @Implement(bffContract.containers.detail)
    detail() {
        return procedure(bffContract.containers.detail)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what this caller may read on the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.detail(input.query.containerId)
            })
    }

    @Implement(bffContract.containers.metrics)
    metrics() {
        return procedure(bffContract.containers.metrics)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what this caller may read on the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.metrics(input.query.containerId)
            })
    }

    @Implement(bffContract.containers.metricHistory)
    metricHistory() {
        return procedure(bffContract.containers.metricHistory)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what this caller may read on the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.metricHistory(
                    input.query.containerId,
                    {
                        since: input.query.since,
                        until: input.query.until,
                        limit: input.query.limit,
                    }
                )
            })
    }

    @Implement(bffContract.containers.processSignal)
    processSignal() {
        return procedure(bffContract.containers.processSignal)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may signal a process; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.processSignal({
                    containerId: input.containerId,
                    pid: input.pid,
                    signal: input.signal,
                })
            })
    }

    @Implement(bffContract.containers.processes)
    processes() {
        return procedure(bffContract.containers.processes)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what this caller may read on the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.processes(input.query.containerId)
            })
    }

    @Implement(bffContract.containers.files)
    files() {
        return procedure(bffContract.containers.files)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what this caller may read on the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.files(
                    input.query.containerId,
                    input.query.path
                )
            })
    }

    @Implement(bffContract.containers.fileRead)
    fileRead() {
        return procedure(bffContract.containers.fileRead)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what this caller may read on the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.readFile(
                    input.query.containerId,
                    input.query.path,
                    input.query.maxBytes
                )
            })
    }

    @Implement(bffContract.containers.fileWrite)
    fileWrite() {
        return procedure(bffContract.containers.fileWrite)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may write in the container, and requires the approval a file write needs; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.writeFile(input)
            })
    }

    @Implement(bffContract.containers.fileDelete)
    fileDelete() {
        return procedure(bffContract.containers.fileDelete)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may change the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.deletePath(
                    input.containerId,
                    input.path
                )
            })
    }

    @Implement(bffContract.containers.fileCreateDirectory)
    fileCreateDirectory() {
        return procedure(bffContract.containers.fileCreateDirectory)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may change the container; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.createDirectory(
                    input.containerId,
                    input.path
                )
            })
    }

    @Implement(bffContract.containers.terminalOpen)
    terminalOpen() {
        return procedure(bffContract.containers.terminalOpen)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may open a shell and consumes the approval it requires; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalOpen(input)
            })
    }

    @Implement(bffContract.containers.terminalStream)
    terminalStream() {
        return procedure(bffContract.containers.terminalStream)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may read the session; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalStream(input.query.sessionId)
            })
    }

    @Implement(bffContract.containers.terminalInput)
    terminalInput() {
        return procedure(bffContract.containers.terminalInput)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may write to the session; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalInput(
                    input.sessionId,
                    input.input
                )
            })
    }

    @Implement(bffContract.containers.terminalClose)
    terminalClose() {
        return procedure(bffContract.containers.terminalClose)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may close the session; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalClose(input.sessionId)
            })
    }

    @Implement(bffContract.containers.terminalResize)
    terminalResize() {
        return procedure(bffContract.containers.terminalResize)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may resize the session; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalResize({
                    sessionId: input.sessionId,
                    cols: input.cols,
                    rows: input.rows,
                })
            })
    }

    @Implement(bffContract.containers.terminalSessions)
    terminalSessions() {
        return procedure(bffContract.containers.terminalSessions)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may read terminal history; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalSessions(
                    input.query.containerId,
                    input.query.limit
                )
            })
    }

    @Implement(bffContract.containers.terminalHistory)
    terminalHistory() {
        return procedure(bffContract.containers.terminalHistory)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may read terminal history; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const containers = yield* ContainersService
                return yield* containers.terminalHistory(
                    input.query.sessionId,
                    {
                        afterSequence: input.query.afterSequence,
                        limit: input.query.limit,
                    }
                )
            })
    }
}
