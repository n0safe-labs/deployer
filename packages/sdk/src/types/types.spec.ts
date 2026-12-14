import { describe, expectTypeOf, it } from 'vitest'

import type { BffContract } from '@deployer/bff-contracts'

import type { DeployerClient } from '../client/client'
import type { ReleaseLogLine, ServiceMetricSample } from './types'
import type { ContractRouterClient } from '@orpc/contract'

type Contract = ContractRouterClient<BffContract>
type Client = DeployerClient

describe('contract-derived types', () => {
    it('exposes the contract namespaces without a duplicate type', () => {
        expectTypeOf<Client['projects']['list']>().toEqualTypeOf<
            Contract['projects']['list']
        >()
        expectTypeOf<Client['services']['get']>().toEqualTypeOf<
            Contract['services']['get']
        >()
        expectTypeOf<Client['releases']['rollback']>().toEqualTypeOf<
            Contract['releases']['rollback']
        >()
        expectTypeOf<Client['serviceRuntime']['scale']>().toEqualTypeOf<
            Contract['serviceRuntime']['scale']
        >()
        expectTypeOf<Client['backups']['list']>().toEqualTypeOf<
            Contract['backups']['list']
        >()
    })

    it('keeps procedure inputs and outputs exact', () => {
        expectTypeOf<
            Parameters<Client['releases']['trigger']>[0]
        >().toEqualTypeOf<Parameters<Contract['releases']['trigger']>[0]>()
        expectTypeOf<
            Awaited<ReturnType<Client['releases']['get']>>
        >().toEqualTypeOf<Awaited<ReturnType<Contract['releases']['get']>>>()
        expectTypeOf<Client['serviceRuntime']['scale']>().toBeCallableWith({
            params: { serviceId: '00000000-0000-4000-8000-000000000001' },
            body: { replicas: 3 },
        })
    })

    it('derives the stream item type from the contract', () => {
        expectTypeOf<ReleaseLogLine>().toMatchTypeOf<{
            id: string
            level: 'debug' | 'info' | 'warn' | 'error'
            text: string
        }>()
        expectTypeOf<ServiceMetricSample>().toMatchTypeOf<{
            containerId: string
            cpu: number
        }>()
        expectTypeOf<
            ReturnType<Client['streams']['releaseLogs']>
        >().toEqualTypeOf<AsyncIterable<ReleaseLogLine>>()
    })

    it('rejects a field the contract does not declare', () => {
        const assertInvalidInput = (client: Client): void => {
            void client.releases.trigger({
                serviceId: '00000000-0000-4000-8000-000000000001',
                // @ts-expect-error `nope` is not part of the trigger input
                nope: true,
            })
        }

        expectTypeOf(assertInvalidInput).toBeFunction()
    })
})
