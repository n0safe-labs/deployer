import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { routeUrlSchema } from '@deployer/contracts-entities/entities/ingress/index'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { statusDomainSchema } from './status-domains'

/**
 * Status-page custom-domain routing/TLS-lane publication, renewal and rollback
 * (I03 feature 1).
 *
 * Route publication records a real binding (published/refused/withdrawn) with
 * the TLS lane it was attached to; the platform route source only emits routes
 * for published bindings of verified active domains on published pages. Renewal
 * requests re-use the same ACME order idempotency key and keep certificate
 * metadata history; rollback restores the previous metadata version or answers
 * a typed `rollback_impossible` refusal.
 */

export const statusDomainRouteTargetSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('api') }),
    z.object({
        kind: z.literal('container'),
        name: z.string().min(1).max(253),
        port: z.number().int().min(1).max(65_535),
    }),
    z.object({ kind: z.literal('url'), url: routeUrlSchema }),
])
export type StatusDomainRouteTargetView = z.output<
    typeof statusDomainRouteTargetSchema
>

export const statusDomainRouteRefusalSchema = z.object({
    code: z.string().min(1).max(120),
    dependency: z.string().min(1).max(200),
    manualPath: z.string().max(500),
    message: z.string().max(1000),
})
export type StatusDomainRouteRefusalView = z.output<
    typeof statusDomainRouteRefusalSchema
>

export const statusDomainRouteBindingSchema = z.object({
    domainId: z.uuid(),
    hostname: z.string().max(253),
    routeName: z.string().min(1).max(80),
    status: z.enum(['published', 'refused', 'withdrawn']),
    provider: z.string().min(1).max(120),
    routeRef: z.string().max(200).nullable(),
    target: statusDomainRouteTargetSchema.nullable(),
    tlsLane: z.enum(['public', 'public-tls']).nullable(),
    tlsMode: z.enum(['acme', 'edge', 'none']).nullable(),
    refusal: statusDomainRouteRefusalSchema.nullable(),
    publishedAt: z.iso.datetime().nullable(),
    withdrawnAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
})
export type StatusDomainRouteBindingView = z.output<
    typeof statusDomainRouteBindingSchema
>

export const statusDomainRouteBindingReadSchema = z.object({
    binding: statusDomainRouteBindingSchema.nullable(),
    generatedAt: z.iso.datetime(),
})
export type StatusDomainRouteBindingRead = z.output<
    typeof statusDomainRouteBindingReadSchema
>

export const statusDomainRollbackInputSchema = z.object({
    rootId: z.uuid(),
    toVersionId: z.uuid().optional(),
})
export type StatusDomainRollbackInput = z.output<
    typeof statusDomainRollbackInputSchema
>

const routeOps = standard.zod(
    statusDomainRouteBindingSchema,
    'statusDomainRouteBinding'
)
const routeReadOps = standard.zod(
    statusDomainRouteBindingReadSchema,
    'statusDomainRouteBindingRead'
)
const renewOps = standard.zod(statusDomainSchema, 'statusDomainRenew')
const rollbackOps = standard.zod(statusDomainSchema, 'statusDomainRollback')
const domainParams = z.object({ domainId: z.uuid() })
const domainQuery = z.object({ rootId: z.uuid() })
const rootBody = z.object({ rootId: z.uuid() })

export const statusDomainPublishRouteContract = routeOps
    .create()
    .path('/status-domains/{domainId}/route/publish')
    .input((b) => b.params(domainParams).body(rootBody))
    .output(statusDomainRouteBindingSchema)
    .summary(
        'Publish the ingress route and TLS lane for a verified active domain'
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusDomainRouteBindingContract = routeReadOps
    .read()
    .path('/status-domains/{domainId}/route')
    .input((b) => b.params(domainParams).query(domainQuery))
    .output(statusDomainRouteBindingReadSchema)
    .summary('Read the persisted route/TLS-lane binding of a custom domain')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusDomainRenewCertificateContract = renewOps
    .create()
    .path('/status-domains/{domainId}/certificate/renew')
    .input((b) => b.params(domainParams).body(rootBody))
    .output(statusDomainSchema)
    .summary('Renew a custom domain certificate inside its renewal window')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusDomainRollbackCertificateContract = rollbackOps
    .create()
    .path('/status-domains/{domainId}/certificate/rollback')
    .input((b) => b.params(domainParams).body(statusDomainRollbackInputSchema))
    .output(statusDomainSchema)
    .summary('Restore the previous certificate metadata version')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const statusDomainsRoutingContract = oc.router({
    publishRoute: statusDomainPublishRouteContract,
    routeBinding: statusDomainRouteBindingContract,
    renewCertificate: statusDomainRenewCertificateContract,
    rollbackCertificate: statusDomainRollbackCertificateContract,
})
export type StatusDomainsRoutingContract = typeof statusDomainsRoutingContract
