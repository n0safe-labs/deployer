import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    CloudflareAppService,
    type CloudflareAppServiceShape,
} from '../cloudflare-app/cloudflare-app.service'

import { CloudflareDnsProviderService } from './cloudflare-dns-provider.service'

type Page = {
    result: unknown[]
    result_info: { page: number; per_page: number; total_count: number }
}

const record = (index: number) => ({
    id: `r-${String(index)}`,
    type: 'A',
    name: `host-${String(index)}.example.com`,
    content: '203.0.113.1',
    ttl: 1,
    proxied: false,
})

/** The list call only; the method under test reads `total_count` and the rows. */
function dnsService(pages: Page[]) {
    const list = vi.fn((params: { page?: number }) => {
        const pageNumber = params.page ?? 1
        const page = pages[pageNumber - 1]
        return Promise.resolve(
            page ?? {
                result: [],
                result_info: {
                    page: pageNumber,
                    per_page: 500,
                    total_count: pages[0]?.result_info.total_count ?? 0,
                },
            }
        )
    })
    const apps = {
        buildClient: () => Effect.succeed({ dns: { records: { list } } }),
    } as unknown as CloudflareAppServiceShape
    const service = provideTo(
        new CloudflareDnsProviderService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(CloudflareAppService, apps)
            ) as Effect.Effect<unknown>
    )
    return { list, service }
}

type ListedRecords = {
    records: { id: string }[]
    total: number
    page: number
    pageSize: number
}

/** The fake discharges the runtime requirements; the rest of the channel is a type, as in its siblings. */
const run = (effect: Effect.Effect<ListedRecords, unknown>) =>
    Effect.runPromise(effect as Effect.Effect<ListedRecords>)

const account = { providerId: 'acc-1', providerType: 'cloudflare' }

describe('CloudflareDnsProviderService.listRecordsFiltered', () => {
    it('reports the provider total, not the collected page length', async () => {
        const { service } = dnsService([
            {
                result: [record(1), record(2)],
                result_info: { page: 1, per_page: 500, total_count: 2 },
            },
        ])

        const answer = await run(
            service.listRecordsFiltered(account, 'zone-1', {
                page: 1,
                pageSize: 50,
            })
        )

        expect(answer.total).toBe(2)
        expect(answer.records).toHaveLength(2)
    })

    it('keeps the provider total when the cap truncates what it collects', async () => {
        const bigPage = (page: number): Page => ({
            result: Array.from({ length: 500 }, (_, index) =>
                record((page - 1) * 500 + index)
            ),
            result_info: { page, per_page: 500, total_count: 5_500 },
        })
        const { list, service } = dnsService([
            bigPage(1),
            bigPage(2),
            bigPage(3),
            bigPage(4),
            bigPage(5),
            bigPage(6),
            bigPage(7),
            bigPage(8),
            bigPage(9),
            bigPage(10),
            bigPage(11),
        ])

        const answer = await run(
            service.listRecordsFiltered(account, 'zone-1', {
                page: 1,
                pageSize: 50,
            })
        )

        // 10 pages of 500 is the MAX_RECORDS safety cap; the total is still the provider's.
        expect(answer.records).toHaveLength(50)
        expect(answer.total).toBe(5_500)
        expect(list).toHaveBeenCalledTimes(10)
    })

    it('stops at the total instead of fetching a further page', async () => {
        const { list, service } = dnsService([
            {
                result: [record(1)],
                result_info: { page: 1, per_page: 500, total_count: 1 },
            },
        ])

        const answer = await run(
            service.listRecordsFiltered(account, 'zone-1', {
                page: 1,
                pageSize: 50,
            })
        )

        expect(answer.total).toBe(1)
        expect(list).toHaveBeenCalledTimes(1)
    })
})
