import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    acmeHttp01AttemptsOutputSchema,
    acmeHttp01CancelInputSchema,
    acmeHttp01ListOutputSchema,
    acmeHttp01ListQuerySchema,
    acmeHttp01OrderSchema,
    acmeHttp01StartInputSchema,
} from './schemas'

/**
 * ACME HTTP-01 solver — screen-shaped BFF procedures for Certificates.
 *
 * The BFF owns no order state: every call delegates to the fleet service with
 * the caller's forwarded credentials and tenant selection, and the answer is
 * the persisted order view (no private key or secret ever crosses this API).
 */

const orderOps = standard.zod(acmeHttp01OrderSchema, 'acmeHttp01Order')
const listOps = standard.zod(acmeHttp01ListOutputSchema, 'acmeHttp01OrderList')
const attemptsOps = standard.zod(
    acmeHttp01AttemptsOutputSchema,
    'acmeHttp01Attempts'
)

const idParams = z.object({ id: z.uuid() })

export const bffAcmeHttp01StartContract = orderOps
    .create()
    .path('/certificates/acme-http-01/orders')
    .input((b) => b.body(acmeHttp01StartInputSchema))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01ResumeContract = orderOps
    .create()
    .path('/certificates/acme-http-01/orders/{id}/resume')
    .input((b) => b.params(idParams))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01StatusContract = orderOps
    .read()
    .path('/certificates/acme-http-01/orders/{id}')
    .input((b) => b.params(idParams))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01ListContract = listOps
    .list()
    .path('/certificates/acme-http-01/orders')
    .input((b) => b.query(acmeHttp01ListQuerySchema))
    .output(acmeHttp01ListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01CancelContract = orderOps
    .create()
    .path('/certificates/acme-http-01/orders/{id}/cancel')
    .input((b) =>
        b
            .params(idParams)
            .body(acmeHttp01CancelInputSchema.optional().default({}))
    )
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01RetryContract = orderOps
    .create()
    .path('/certificates/acme-http-01/orders/{id}/retry')
    .input((b) => b.params(idParams).body(z.object({})))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01AttemptsContract = attemptsOps
    .list()
    .path('/certificates/acme-http-01/orders/{id}/attempts')
    .input((b) => b.params(idParams))
    .output(acmeHttp01AttemptsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffAcmeHttp01Contract = oc.router({
    start: bffAcmeHttp01StartContract,
    resume: bffAcmeHttp01ResumeContract,
    status: bffAcmeHttp01StatusContract,
    list: bffAcmeHttp01ListContract,
    cancel: bffAcmeHttp01CancelContract,
    retry: bffAcmeHttp01RetryContract,
    attempts: bffAcmeHttp01AttemptsContract,
})

export type AcmeHttp01BffContract = typeof bffAcmeHttp01Contract
