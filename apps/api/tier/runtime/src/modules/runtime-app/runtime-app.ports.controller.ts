import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    domainAppNetworkPortAllocateContract,
    domainAppNetworkPortExposeContract,
    domainAppNetworkPortReleaseContract,
    domainAppNetworkPortsListContract,
} from '@deployer/runtime-app-contracts/modules/network/index'
import type { RuntimeScope } from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppPortsService } from './runtime-app.ports.service'

const NETWORK_READ_SCOPES = [
    'network.read',
] as const satisfies readonly RuntimeScope[]
const NETWORK_MANAGE_SCOPES = [
    'network.manage',
] as const satisfies readonly RuntimeScope[]

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    let value: unknown = record[name]
    if (value === undefined) value = record[name.toLowerCase()]
    if (value === undefined) {
        const matchingKey = Object.keys(record).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        )
        if (matchingKey !== undefined) value = record[matchingKey]
    }
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

/** Runtime-app H04 public child port routes: list/allocate/expose/release. */
@Controller()
export class RuntimeAppPortsController {
    @Implement(domainAppNetworkPortsListContract)
    networkPortsList() {
        return procedure(domainAppNetworkPortsListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    NETWORK_READ_SCOPES
                )
                const service = yield* RuntimeAppPortsService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .listPorts(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppNetworkPortAllocateContract)
    networkPortAllocate() {
        return procedure(domainAppNetworkPortAllocateContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    NETWORK_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppPortsService
                const builders = errors as unknown as G03ErrorBuilders
                const idempotencyKey = headerOf(context, 'idempotency-key')
                return yield* service
                    .allocatePort(claims, bodyOf(input), idempotencyKey)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppNetworkPortExposeContract)
    networkPortExpose() {
        return procedure(domainAppNetworkPortExposeContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    NETWORK_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppPortsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { publicationId?: string } },
                    { publicationId: '' }
                )
                const body = bodyOf(input)
                return yield* service
                    .exposePort(claims, params.publicationId ?? '', body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppNetworkPortReleaseContract)
    networkPortRelease() {
        return procedure(domainAppNetworkPortReleaseContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    NETWORK_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppPortsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { publicationId?: string } },
                    { publicationId: '' }
                )
                return yield* service
                    .releasePort(claims, params.publicationId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
