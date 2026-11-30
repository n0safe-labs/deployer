import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The per-service scrape descriptor a Prometheus/VM job consumes.
 *
 * The runtime owns the settings, so it owns the answer: a scrape job asks for one
 * service and receives the target shape, or the reason the saved configuration is not
 * scrapable. There is no agent protocol here — the job reads this over HTTP.
 */
export const observabilityScrapeDescriptorSchema = z.object({
    enabled: z.boolean(),
    path: z.string(),
    /** `0` when scraping is disabled. */
    port: z.number().int().min(0).max(65_535),
    scheme: z.enum(['http', 'https']),
    intervalSeconds: z.number().positive(),
    labels: z.record(z.string(), z.string()),
})
export type ObservabilityScrapeDescriptor = z.output<
    typeof observabilityScrapeDescriptorSchema
>

export const observabilityScrapeResultSchema = z.discriminatedUnion('ok', [
    z.object({
        ok: z.literal(true),
        descriptor: observabilityScrapeDescriptorSchema,
    }),
    z.object({ ok: z.literal(false), reason: z.string() }),
])
export type ObservabilityScrapeResult = z.output<
    typeof observabilityScrapeResultSchema
>

const ops = standard.zod(observabilityScrapeResultSchema, 'observabilityScrape')

export const observabilityScrapeContract = ops
    .list()
    .path('/observability/scrape')
    .summary('Resolve the scrape descriptor of a service')
    .input((b) => b.query(z.object({ serviceId: z.uuid() })))
    .output(observabilityScrapeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const observabilityContract = oc
    // No `prefix`: the procedure path is already absolute, and a prefix would make the
    // contract-surface walker concatenate it twice.
    .meta(openapi({ tags: ['Observability'] }))
    .router({
        scrape: observabilityScrapeContract,
    })

export type ObservabilityContract = typeof observabilityContract
