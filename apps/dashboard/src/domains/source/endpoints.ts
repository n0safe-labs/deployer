import { orpc } from '@/lib/orpc'

/**
 * The source domain's oRPC endpoints, flat-aliased.
 *
 * Exception — the archive upload (`./upload/archive-store.ts`): `uploadArchive`
 * POSTs `FormData` through a raw `fetch` to `/uploads/archives`. oRPC's JSON
 * link cannot carry `FormData`, so that one call stays raw fetch by design and
 * has NO endpoint alias and NO trio mutation here. Only the release-policy
 * read/write below go through oRPC.
 */
export const sourceEndpoints = {
    policyRead: orpc.releases.policy.read,
    policyWrite: orpc.releases.policy.write,
} as const

export type SourceEndpoints = typeof sourceEndpoints
