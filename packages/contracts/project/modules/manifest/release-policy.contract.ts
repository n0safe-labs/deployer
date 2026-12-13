import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    releasePolicyRecordSchema,
    releasePolicyWriteSchema,
} from './release-policy/release-policy'

/**
 * The release policy of one service, as a read/write pair.
 *
 * The path is project-scoped because authorization is project-scoped: the
 * controller checks `Project.can('read'|'write').on(projectId)`, exactly like
 * the manifest endpoints beside it. The service id is the subject.
 *
 * The write is a full replace with an optional expected version. An editor that
 * saved from a stale tab gets a conflict instead of silently dropping the other
 * operator's freeze windows.
 */

const policyOps = standard.zod(
    releasePolicyRecordSchema,
    'serviceReleasePolicy'
)

export const serviceReleasePolicyReadContract = policyOps
    .read()
    .summary('Read a service release policy (secrets redacted)')
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('projectId', z.uuid())}/services/${p('serviceId', z.uuid())}/release-policy`
        )
    )
    .output(releasePolicyRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceReleasePolicyWriteContract = policyOps
    .update({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Replace a service release policy (version-guarded)')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/services/${p('serviceId', z.uuid())}/release-policy`
            )
            .body(releasePolicyWriteSchema)
    )
    .output(releasePolicyRecordSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
