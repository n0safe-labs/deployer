import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    acmeHttp01AttemptsOutputSchema,
    acmeHttp01AttemptSchema,
    acmeHttp01CancelInputSchema,
    acmeHttp01ListOutputSchema,
    acmeHttp01ListQuerySchema,
    acmeHttp01OrderSchema,
    acmeHttp01OrderStatusSchema,
    acmeHttp01StartInputSchema,
} from './schemas'

const orderOps = standard.zod(acmeHttp01OrderSchema, 'acmeHttp01Order')
const listOps = standard.zod(acmeHttp01ListOutputSchema, 'acmeHttp01OrderList')
const attemptsOps = standard.zod(
    acmeHttp01AttemptsOutputSchema,
    'acmeHttp01Attempts'
)

const idParams = z.object({ id: z.uuid() })

export const acmeHttp01StartOrderContract = orderOps
    .create()
    .path('/acme/http-01/orders')
    .input((b) => b.body(acmeHttp01StartInputSchema))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const acmeHttp01ResumeOrderContract = orderOps
    .create()
    .path('/acme/http-01/orders/{id}/resume')
    .input((b) => b.params(idParams))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const acmeHttp01GetOrderContract = orderOps
    .read()
    .path('/acme/http-01/orders/{id}')
    .input((b) => b.params(idParams))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e, {
            without: ['unauthorized'],
        }),
    ])
    .build()

export const acmeHttp01ListOrdersContract = listOps
    .list()
    .path('/acme/http-01/orders')
    .input((b) => b.query(acmeHttp01ListQuerySchema))
    .output(acmeHttp01ListOutputSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e, {
            without: ['conflict', 'unauthorized'],
        }),
    ])
    .build()

export const acmeHttp01CancelOrderContract = orderOps
    .create()
    .path('/acme/http-01/orders/{id}/cancel')
    .input((b) =>
        b
            .params(idParams)
            .body(acmeHttp01CancelInputSchema.optional().default({}))
    )
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const acmeHttp01RetryOrderContract = orderOps
    .create()
    .path('/acme/http-01/orders/{id}/retry')
    .input((b) => b.params(idParams).body(z.object({}).optional().default({})))
    .output(acmeHttp01OrderSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const acmeHttp01ListAttemptsContract = attemptsOps
    .list()
    .path('/acme/http-01/orders/{id}/attempts')
    .input((b) => b.params(idParams))
    .output(acmeHttp01AttemptsOutputSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e, {
            without: ['conflict', 'unauthorized'],
        }),
    ])
    .build()

export const acmeHttp01OrderStatusFilterSchema = acmeHttp01OrderStatusSchema

export const acmeHttp01Contract = {
    start: acmeHttp01StartOrderContract,
    resume: acmeHttp01ResumeOrderContract,
    get: acmeHttp01GetOrderContract,
    status: acmeHttp01GetOrderContract,
    list: acmeHttp01ListOrdersContract,
    cancel: acmeHttp01CancelOrderContract,
    retry: acmeHttp01RetryOrderContract,
    attempts: acmeHttp01ListAttemptsContract,
}

export type AcmeHttp01Contract = typeof acmeHttp01Contract
export type { AcmeHttp01AttemptView } from './schemas'
export { acmeHttp01AttemptSchema }
