import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { sealedEnvelopeSchema } from '../security'

import {
    relayAcceptedSchema,
    relayCodeInputSchema,
    relayCommandInputSchema,
    relayCreateSessionInputSchema,
    relayCreateSessionOutputSchema,
    relayDescribeInputSchema,
    relayDescribeOutputSchema,
    relayEventSchema,
    relayHelloInputSchema,
    relayRevokeInputSchema,
    relayStatusOutputSchema,
} from './schemas'

const describeOps = standard.zod(relayDescribeOutputSchema, 'relayDescribe')
const statusOps = standard.zod(relayStatusOutputSchema, 'relayStatus')
const acceptedOps = standard.zod(relayAcceptedSchema, 'relayAccepted')
const createOps = standard.zod(
    relayCreateSessionOutputSchema,
    'relayCreateSession'
)
const eventOps = standard.zod(relayEventSchema, 'relayEvent')

export const setupRelayContract = oc
    .meta(openapi({ tags: ['SetupRelay'], prefix: '/setup/relay' }))
    .router({
        session: {
            describe: describeOps
                .list()
                .path('/session/describe')
                .input((b) => b.query(relayDescribeInputSchema))
                .output(relayDescribeOutputSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            hello: acceptedOps
                .create()
                .path('/session/hello')
                .input(relayHelloInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            code: acceptedOps
                .create()
                .path('/session/code')
                .input(relayCodeInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            status: statusOps
                .list()
                .path('/session/status')
                .input((b) => b.query(relayDescribeInputSchema))
                .output(relayStatusOutputSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            command: acceptedOps
                .create()
                .path('/session/command')
                .input(relayCommandInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),

            events: eventOps
                .list()
                .path('/session/events')
                .input((b) =>
                    b.query(
                        relayDescribeInputSchema.extend({
                            /** Resume after this outer sequence; also sent as Last-Event-ID by SSE clients. */
                            afterSequence: z.coerce
                                .number()
                                .int()
                                .nonnegative()
                                .optional(),
                        })
                    )
                )
                .output((b) => b.observable(sealedEnvelopeSchema))
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
        },
    })

export const setupTunnelContract = oc
    .meta(openapi({ tags: ['SetupTunnel'] }))
    .router({
        tunnel: {
            info: describeOps
                .list()
                .path('/tunnel/info')
                .input(z.object({}))
                .output(relayDescribeOutputSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
        },
        pairing: {
            hello: acceptedOps
                .create()
                .path('/pairing/hello')
                .input(relayHelloInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
            code: acceptedOps
                .create()
                .path('/pairing/code')
                .input(relayCodeInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
        },
        session: {
            command: acceptedOps
                .create()
                .path('/session/command')
                .input(relayCommandInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
            events: eventOps
                .list()
                .path('/session/events')
                .input(
                    z.object({
                        afterSequence: z
                            .number()
                            .int()
                            .nonnegative()
                            .optional(),
                    })
                )
                .output((b) => b.observable(sealedEnvelopeSchema))
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
        },
    })

export const configuratorControlContract = oc
    .meta(openapi({ tags: ['SetupControl'], prefix: '/setup/control' }))
    .router({
        session: {
            create: createOps
                .create()
                .path('/session/create')
                .input(relayCreateSessionInputSchema)
                .output(relayCreateSessionOutputSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
            revoke: acceptedOps
                .create()
                .path('/session/revoke')
                .input(relayRevokeInputSchema)
                .output(relayAcceptedSchema)
                .errors((e) => [...standardDomainErrorContracts(e)])
                .build(),
        },
    })

export type SetupRelayContract = typeof setupRelayContract
export type SetupTunnelContract = typeof setupTunnelContract
export type ConfiguratorControlContract = typeof configuratorControlContract
