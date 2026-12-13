'use client'

import type {
    QueryKey,
    UseMutationOptions,
    UseQueryOptions,
} from '@tanstack/react-query'

import { orpcClient } from '@/lib/orpc'

import type {
    CurrentDevSession,
    CurrentDevSessionInput,
    HeartbeatDevSessionInput,
    HeartbeatDevSessionResult,
    SetDevSessionCapabilityInput,
    SetDevSessionCapabilityResult,
    StartDevSessionInput,
    StartDevSessionResult,
    StopDevSessionInput,
    StopDevSessionResult,
} from './types'

/**
 * The dev-sessions domain's BFF procedures, flat by operation.
 *
 * The BFF contract (`devSessionsBffContract`, registered as `devSessions` in
 * the `bffContract` barrel) currently composes its inputs as
 * `{ params: { id }, query }` for the read and a bare body for the writes,
 * because the five procedures are built from the `standard.zod` operation
 * family. Until that shape is corrected to the `{ query }` / `{ body }`
 * precedent every other BFF module follows (open D04 follow-up), the client
 * below is reached through one cast typed from the contract.
 *
 * The leaf shape mirrors the oRPC TanStack utils, so switching to
 * `orpc.devSessions.*` afterwards is a drop-in for the hooks.
 * `heartbeat` carries its token only as the presented-once call input —
 * never cached, persisted or logged here.
 */

interface DevSessionsRouterClient {
    current(input: CurrentDevSessionInput): Promise<CurrentDevSession>
    start(input: StartDevSessionInput): Promise<StartDevSessionResult>
    stop(input: StopDevSessionInput): Promise<StopDevSessionResult>
    heartbeat(
        input: HeartbeatDevSessionInput
    ): Promise<HeartbeatDevSessionResult>
    setCapability(
        input: SetDevSessionCapabilityInput
    ): Promise<SetDevSessionCapabilityResult>
}

const devSessionsClient = (
    orpcClient as unknown as { devSessions: DevSessionsRouterClient }
).devSessions

interface DevSessionLeaf<Input, Output> {
    call(input: Input): Promise<Output>
    key(): QueryKey
    queryKey(arg?: { input: Input }): QueryKey
    queryOptions(arg: {
        input: Input
    }): UseQueryOptions<Output, Error, Output, QueryKey>
    mutationOptions(): UseMutationOptions<Output, Error, Input>
}

function makeLeaf<Input, Output>(
    name: string,
    call: (input: Input) => Promise<Output>
): DevSessionLeaf<Input, Output> {
    const queryKey = (arg?: { input: Input }): QueryKey =>
        arg === undefined
            ? ['devSessions', name]
            : ['devSessions', name, arg.input]
    return {
        call,
        key: () => queryKey(),
        queryKey,
        queryOptions: (arg) => ({
            queryKey: queryKey(arg),
            queryFn: () => call(arg.input),
        }),
        mutationOptions: () => ({ mutationFn: (input: Input) => call(input) }),
    }
}

export const devSessionsEndpoints = {
    current: makeLeaf('current', (input: CurrentDevSessionInput) =>
        devSessionsClient.current(input)
    ),
    start: makeLeaf('start', (input: StartDevSessionInput) =>
        devSessionsClient.start(input)
    ),
    stop: makeLeaf('stop', (input: StopDevSessionInput) =>
        devSessionsClient.stop(input)
    ),
    heartbeat: makeLeaf('heartbeat', (input: HeartbeatDevSessionInput) =>
        devSessionsClient.heartbeat(input)
    ),
    setCapability: makeLeaf(
        'setCapability',
        (input: SetDevSessionCapabilityInput) =>
            devSessionsClient.setCapability(input)
    ),
} as const
