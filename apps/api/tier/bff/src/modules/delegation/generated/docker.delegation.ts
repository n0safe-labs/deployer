/**
 * GENERATED — the `docker` surface, delegated to `runtime`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE ────────────────────────────────────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).effect(...)`, the one handler form the
 * requirement audit understands. The registry is an Effect service (`ServiceClients`), so a
 * missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import { dockerContract } from '@deployer/runtime-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class DockerDelegationController {
    @Implement(dockerContract.containers.list)
    containers_list() {
        return procedure(dockerContract.containers.list).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.list(input)
        })
    }

    @Implement(dockerContract.containers.grouped)
    containers_grouped() {
        return procedure(dockerContract.containers.grouped).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.grouped(input)
        })
    }

    @Implement(dockerContract.containers.linked)
    containers_linked() {
        return procedure(dockerContract.containers.linked).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.linked(input)
        })
    }

    @Implement(dockerContract.containers.inspect)
    containers_inspect() {
        return procedure(dockerContract.containers.inspect).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.inspect(input)
        })
    }

    @Implement(dockerContract.containers.actions.run)
    containers_actions_run() {
        return procedure(dockerContract.containers.actions.run).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.actions.run(input)
            }
        )
    }

    @Implement(dockerContract.containers.streams.inspect)
    containers_streams_inspect() {
        return procedure(dockerContract.containers.streams.inspect).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.streams.inspect(input)
            }
        )
    }

    @Implement(dockerContract.containers.streams.logs)
    containers_streams_logs() {
        return procedure(dockerContract.containers.streams.logs).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.streams.logs(input)
            }
        )
    }

    @Implement(dockerContract.containers.streams.processes)
    containers_streams_processes() {
        return procedure(dockerContract.containers.streams.processes).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.streams.processes(input)
            }
        )
    }

    @Implement(dockerContract.containers.streams.processLogs)
    containers_streams_processLogs() {
        return procedure(dockerContract.containers.streams.processLogs).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.streams.processLogs(input)
            }
        )
    }

    @Implement(dockerContract.containers.processes.list)
    containers_processes_list() {
        return procedure(dockerContract.containers.processes.list).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.processes.list(input)
            }
        )
    }

    @Implement(dockerContract.containers.logs.list)
    containers_logs_list() {
        return procedure(dockerContract.containers.logs.list).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.logs.list(input)
            }
        )
    }

    @Implement(dockerContract.containers.filesystem.list)
    containers_filesystem_list() {
        return procedure(dockerContract.containers.filesystem.list).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.filesystem.list(input)
            }
        )
    }

    @Implement(dockerContract.containers.filesystem.read)
    containers_filesystem_read() {
        return procedure(dockerContract.containers.filesystem.read).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.filesystem.read(input)
            }
        )
    }

    @Implement(dockerContract.containers.filesystem.write)
    containers_filesystem_write() {
        return procedure(dockerContract.containers.filesystem.write).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.filesystem.write(input)
            }
        )
    }

    @Implement(dockerContract.containers.filesystem.deletePath)
    containers_filesystem_deletePath() {
        return procedure(
            dockerContract.containers.filesystem.deletePath
        ).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.filesystem.deletePath(input)
        })
    }

    @Implement(dockerContract.containers.filesystem.renamePath)
    containers_filesystem_renamePath() {
        return procedure(
            dockerContract.containers.filesystem.renamePath
        ).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.filesystem.renamePath(input)
        })
    }

    @Implement(dockerContract.containers.filesystem.createDirectory)
    containers_filesystem_createDirectory() {
        return procedure(
            dockerContract.containers.filesystem.createDirectory
        ).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .containers.filesystem.createDirectory(input)
        })
    }

    @Implement(dockerContract.containers.terminal.open)
    containers_terminal_open() {
        return procedure(dockerContract.containers.terminal.open).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.terminal.open(input)
            }
        )
    }

    @Implement(dockerContract.containers.terminal.stream)
    containers_terminal_stream() {
        return procedure(dockerContract.containers.terminal.stream).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.terminal.stream(input)
            }
        )
    }

    @Implement(dockerContract.containers.terminal.sendInput)
    containers_terminal_sendInput() {
        return procedure(dockerContract.containers.terminal.sendInput).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.terminal.sendInput(input)
            }
        )
    }

    @Implement(dockerContract.containers.terminal.close)
    containers_terminal_close() {
        return procedure(dockerContract.containers.terminal.close).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .containers.terminal.close(input)
            }
        )
    }

    @Implement(dockerContract.images.list)
    images_list() {
        return procedure(dockerContract.images.list).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .images.list(input)
        })
    }

    @Implement(dockerContract.images.inspect)
    images_inspect() {
        return procedure(dockerContract.images.inspect).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .images.inspect(input)
        })
    }

    @Implement(dockerContract.images.streams.inspect)
    images_streams_inspect() {
        return procedure(dockerContract.images.streams.inspect).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .images.streams.inspect(input)
            }
        )
    }

    @Implement(dockerContract.images.security.scanning.stream)
    images_security_scanning_stream() {
        return procedure(dockerContract.images.security.scanning.stream).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .images.security.scanning.stream(input)
            }
        )
    }

    @Implement(dockerContract.networks.list)
    networks_list() {
        return procedure(dockerContract.networks.list).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .networks.list(input)
        })
    }

    @Implement(dockerContract.volumes.list)
    volumes_list() {
        return procedure(dockerContract.volumes.list).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .volumes.list(input)
        })
    }

    @Implement(dockerContract.runtime.snapshot)
    runtime_snapshot() {
        return procedure(dockerContract.runtime.snapshot).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .runtime.snapshot(input)
        })
    }

    @Implement(dockerContract.runtime.stream)
    runtime_stream() {
        return procedure(dockerContract.runtime.stream).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .runtime.stream(input)
        })
    }

    @Implement(dockerContract.runtime.activity.list)
    runtime_activity_list() {
        return procedure(dockerContract.runtime.activity.list).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .runtime.activity.list(input)
            }
        )
    }

    @Implement(dockerContract.runtime.activity.detail)
    runtime_activity_detail() {
        return procedure(dockerContract.runtime.activity.detail).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .runtime.activity.detail(input)
            }
        )
    }

    @Implement(dockerContract.runtime.activityStream)
    runtime_activityStream() {
        return procedure(dockerContract.runtime.activityStream).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', dockerContract)
                    .runtime.activityStream(input)
            }
        )
    }

    @Implement(dockerContract.entity.list)
    entity_list() {
        return procedure(dockerContract.entity.list).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .entity.list(input)
        })
    }

    @Implement(dockerContract.entity.inspect)
    entity_inspect() {
        return procedure(dockerContract.entity.inspect).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .entity.inspect(input)
        })
    }

    @Implement(dockerContract.entity.stream)
    entity_stream() {
        return procedure(dockerContract.entity.stream).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', dockerContract)
                .entity.stream(input)
        })
    }
}
