import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The API version handshake — what `deployer version` reads when it is online.
 *
 * Public: the CLI calls it BEFORE it has a credential (on `login`), and a
 * version check that requires a session cannot report the mismatch that stops a
 * login. It carries no data beyond how this process was built.
 */
export const systemInfoSchema = z.object({
    service: z.literal('bff'),
    apiVersion: z.literal(1),
    /** Semver of `@deployer/bff-contracts`; the CLI compares majors. */
    contractVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    /** The release manifest / build the process runs. */
    buildVersion: z.string().min(1),
    /** The configurator protocol this API speaks; reported for `configure`, not enforced for client reads. */
    protocolVersion: z.number().int().positive(),
    startedAt: z.string(),
    /** Server clock, so the CLI can warn about skew without changing its own clock. */
    serverTime: z.string(),
})
export type SystemInfo = z.output<typeof systemInfoSchema>

const systemInfoOps = standard.zod(systemInfoSchema, 'systemInfo')

export const systemInfoContract = systemInfoOps
    .list()
    .path('/system/info')
    .input(z.object({}).optional())
    .output(systemInfoSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const systemContract = oc.router({
    info: systemInfoContract,
})

export type SystemContract = typeof systemContract
