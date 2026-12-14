import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    buildServerConfigObjectSchema,
    buildServerConfigViewSchema,
    buildServerStatusSchema,
    buildServerTestResultSchema,
    buildServerUpdateBodySchema,
} from '@deployer/runtime-contracts'

export * from '@deployer/runtime-contracts/modules/build-servers'

/**
 * Build servers — Settings → Build servers.
 *
 * The runtime owns the stored configuration, the sealed TLS material, the
 * dockerode client and the live probe. The console's public surface is
 * `/build-servers/*`; these procedures preserve the runtime's shapes and only
 * normalise the namespace prefix.
 *
 * Reads are authenticated; the runtime and this BFF both require a platform
 * operator role for the write and the test.
 */

const configOps = standard.zod(
    buildServerConfigObjectSchema,
    'buildServerConfig'
)
const statusOps = standard.zod(buildServerStatusSchema, 'buildServerStatus')
const testOps = standard.zod(buildServerTestResultSchema, 'buildServerTest')

export const bffBuildServerGetContract = configOps
    .read()
    .path('/')
    .input(z.object({}))
    .output(buildServerConfigViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffBuildServerUpdateContract = configOps
    .create()
    .method('PUT')
    .path('/')
    .input((b) => b.body(buildServerUpdateBodySchema))
    .output(buildServerConfigViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Test the saved configuration; the probe never takes a URL from the body. */
export const bffBuildServerTestContract = testOps
    .create()
    .path('/test')
    .input(z.object({}))
    .output(buildServerTestResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffBuildServerStatusContract = statusOps
    .read()
    .path('/status')
    .input(z.object({}))
    .output(buildServerStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildServersContract = oc
    .meta(openapi({ tags: ['Build Servers'], prefix: '/build-servers' }))
    .router({
        get: bffBuildServerGetContract,
        update: bffBuildServerUpdateContract,
        test: bffBuildServerTestContract,
        status: bffBuildServerStatusContract,
    })

export type BuildServersContract = typeof buildServersContract
