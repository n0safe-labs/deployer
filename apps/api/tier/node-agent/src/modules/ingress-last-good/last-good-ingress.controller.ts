import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'

import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { procedure } from '@deployer/nest-effect'
import {
    lastGoodIngressReadContract,
    lastGoodIngressStatusContract,
} from '@deployer/node-agent-contracts/node/last-good-ingress'
import { standardErrorOptions } from '@deployer/orpc-utils'

import { requireNodeDoor } from '../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../core/orpc/serve'
import { LastGoodIngressStoreError } from '../../local/last-good-ingress-store/last-good-ingress-store'
import { IngressLastGood } from '../ingress-last-good/ingress-last-good.service'

function mapLastGoodFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (error instanceof LastGoodIngressStoreError) {
                const options = standardErrorOptions(
                    'dependency_missing',
                    error.publicMessage()
                )
                return new ORPCError('FAILED_DEPENDENCY', {
                    status: options.status,
                    message: options.message,
                    data: {
                        ...options.data,
                        lane: error.lane ?? null,
                        kind: error.detailKind ?? 'io',
                        reason: error.reason ?? null,
                        manualPath: error.manualPath ?? null,
                    },
                })
            }
            return error
        })
    )
}

/**
 * Node-local last-good ingress cache read/status (I07 F4).
 *
 * Served on the local node door only (`door: 'node'`) so a peer agent cannot
 * inspect a partitioned node's cached ingress document, and absent from
 * `SERVICE_DOOR_PROCEDURES`. Missing or corrupt cache files return typed
 * failures naming the manual restore path, never an empty document.
 */
@Controller()
export class LastGoodIngressController extends MeshController {
    static readonly procedures = declareProcedures({
        status: {
            door: 'node',
            group: 'lastGoodIngress',
            key: 'status',
            contract: lastGoodIngressStatusContract,
        },
        read: {
            door: 'node',
            group: 'lastGoodIngress',
            key: 'read',
            contract: lastGoodIngressReadContract,
        },
    })

    status() {
        return procedure(lastGoodIngressStatusContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* IngressLastGood
                    return yield* mapLastGoodFailure(
                        service.status(input.query.lane)
                    )
                })
            )
        })
    }

    read() {
        return procedure(lastGoodIngressReadContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const service = yield* IngressLastGood
                    const lane = input.query.lane
                    const entry = yield* mapLastGoodFailure(
                        service.lastGood(lane)
                    )
                    const status = yield* mapLastGoodFailure(
                        service.status(entry.lane)
                    )
                    return { status, entry }
                })
            )
        })
    }
}
