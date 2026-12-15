/**
 * C06 — the provider webhook ingress contract.
 *
 * One route serves every provider: the path segment names it, the headers
 * carry the delivery identity and signature, and the body stays unparsed here
 * (each provider's payload is narrowed by its handler). The route guard —
 * signature verification + the delivery idempotency claim — is the fleet
 * module's job, so this contract only describes the wire.
 */
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import z from 'zod/v4'

import { pullRequestPreviewStatusSchema } from './schema'

/**
 * Delivery headers for all four providers, all optional: a provider sends only
 * its own subset, and the guard fails CLOSED when the one it needs is absent.
 */
export const gitProviderWebhookHeadersSchema = z.object({
    // GitHub
    'x-github-event': z.string().optional(),
    'x-github-delivery': z.string().optional(),
    'x-hub-signature-256': z.string().optional(),
    // GitLab
    'x-gitlab-event': z.string().optional(),
    'x-gitlab-token': z.string().optional(),
    'x-gitlab-event-uuid': z.string().optional(),
    'idempotency-key': z.string().optional(),
    // Bitbucket
    'x-event-key': z.string().optional(),
    'x-hub-signature': z.string().optional(),
    'x-request-uuid': z.string().optional(),
    'x-hook-uuid': z.string().optional(),
    // Gitea
    'x-gitea-event': z.string().optional(),
    'x-gitea-delivery': z.string().optional(),
    'x-gitea-signature': z.string().optional(),
})

export type GitProviderWebhookHeaders = z.output<
    typeof gitProviderWebhookHeadersSchema
>

export const receiveGitProviderWebhookOutputSchema = z.object({
    received: z.literal(true),
    /** The delivery id the guard claimed (provider header or a stable fingerprint). */
    deliveryId: z.string(),
    /** The provider event key (`pull_request`, `merge_request`, …). */
    action: z.string(),
    /** What the delivery did to each preview it touched. */
    previews: z.array(
        z.object({
            id: z.string(),
            serviceId: z.string(),
            status: pullRequestPreviewStatusSchema,
            /** Why the delivery did not provision/update, when it did not. */
            reason: z.string().nullable(),
        })
    ),
})

export type ReceiveGitProviderWebhookOutput = z.output<
    typeof receiveGitProviderWebhookOutputSchema
>

const webhookOps = standard.zod(
    receiveGitProviderWebhookOutputSchema,
    'gitProviderWebhookDelivery'
)

export const receiveWebhookContract = webhookOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/webhooks/git-providers/${p('provider', z.string())}`
            )
            .body(z.unknown())
            .headers(gitProviderWebhookHeadersSchema)
    )
    .output(receiveGitProviderWebhookOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
