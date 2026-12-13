import { oc } from '@orpc/contract'
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { route } from '@deployer/orpc-utils/builder'
import { fromAbortable } from '@n0safe-labs/effect-core'
import { signSystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClientShape } from '@deployer/shared/server'

/**
 * The project tier's `activity.record` HTTP door, reached from the runtime
 * tier (D05 §g): `deployment_started`, `deployment_finished` and
 * `release_created` are runtime facts, but the feed lives in the project
 * tier, so the runtime records them across the wire — as the system, never
 * as a forged user.
 *
 * ── WHY THE CONTRACT IS DECLARED HERE ──────────────────────────────────────
 * A service imports only its own contract package, and the runtime does not
 * depend on `@deployer/project-contracts`: adding that dependency is an
 * integration decision (it changes `package.json` and the lockfile), so —
 * exactly as `rotation-peer.contracts.ts` does for the rotation procedures —
 * this file carries the exact wire shape of
 * `@deployer/project-contracts/modules/activity` (`POST /activity`, body
 * `projectActivityRecordInputSchema`, output `{id}`) instead:
 *
 *  - `projectId` is a uuid; the project tier stamps `organizationId` from
 *    the project row, so the caller never supplies a tenant.
 *  - `actorKind: 'system'` always, with NO `actorId` — the door's one
 *    invariant (`user` acts name their user) is therefore satisfied by
 *    construction, and no user is forged.
 *  - `kind` is the documented D05 vocabulary, bounded here exactly as the
 *    owning schema bounds it.
 *
 * Both path and body must stay byte-for-byte equal to the owning contract.
 * When the integration note says "replace with the shared contract", do
 * that and delete this declaration; until then this is the only duplication.
 *
 * ── HOW THE DOOR IS REACHED ────────────────────────────────────────────────
 * The project controller gates `record` with
 * `requireSystemActor('project')`: a signed system-actor claim addressed to
 * the project service, presented in the `x-deployer-system-actor` header.
 * The dedicated `ServiceClient.systemActorClientFor` is the supported seam
 * for exactly that (the `ApprovalGuard` precedent): it carries only the
 * claim, which is all this door needs — the recorder stamps the tenant from
 * the project row, so no organization header is required.
 *
 * The collaborators are captured by the constructor (they are plain Nest
 * providers, not Effect requirements), so the deployment module provides
 * the client with `new ProjectActivityClient.live(serviceClient,
 * platformSecret)` and callers keep a requirement-free shape.
 */
const projectActivityRecordInputSchema = z
    .object({
        projectId: z.uuid(),
        actorId: z.string().min(1).max(200).nullable().optional(),
        actorKind: z.enum(['user', 'system']),
        kind: z.string().trim().min(1).max(100),
        resourceKind: z.enum([
            'project',
            'service',
            'release',
            'incident',
            'deployment',
            'environment',
        ]),
        resourceId: z.string().min(1).max(300),
        resourceLabel: z.string().trim().min(1).max(300).nullable().optional(),
        href: z.string().trim().min(1).max(2000),
        detail: z.string().trim().min(1).max(1000).nullable().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()
    .superRefine((input, ctx) => {
        if (input.actorKind === 'user' && !input.actorId) {
            ctx.addIssue({
                code: 'custom',
                path: ['actorId'],
                message: 'actorId is required when actorKind is user',
            })
        }
    })

export type ProjectActivityRecordInput = z.output<
    typeof projectActivityRecordInputSchema
>

const projectActivityContract = oc.router({
    record: route({
        method: 'POST',
        path: '/activity',
    })
        .input((b) => b.body(projectActivityRecordInputSchema))
        .output(z.object({ id: z.uuid() }))
        .build(),
})

export type ProjectActivityClientShape = {
    /**
     * Append one feed entry through the project tier's `activity.record`
     * door, as the system.
     *
     * NEVER fails: recording is a side fact of a deployment transition or a
     * release-set creation, and a feed outage must not fail either. Every
     * failure — no platform secret to sign with, the project tier
     * unreachable or refusing — is warned (kind + projectId named) and
     * swallowed. Callers may still wrap the call defensively; the promise
     * an Effect runner sees here never rejects.
     */
    readonly record: (
        input: ProjectActivityRecordInput
    ) => Effect.Effect<void, never>
}

export class ProjectActivityClient extends Context.Service<
    ProjectActivityClient,
    ProjectActivityClientShape
>()('runtime/ProjectActivityClient') {
    static readonly live = class ProjectActivityClientImpl implements ProjectActivityClientShape {
        constructor(
            private readonly services: ServiceClientShape,
            private readonly secrets: PlatformSecretShape
        ) {}

        record(input: ProjectActivityRecordInput): Effect.Effect<void, never> {
            const { services, secrets } = this
            return Effect.gen(function* () {
                const secret = yield* secrets.get()
                if (secret === null || secret === '') {
                    yield* Effect.logWarning(
                        `project activity "${input.kind}" for project ${input.projectId} was not recorded: the platform secret is unavailable, so no system-actor claim can be signed`
                    )
                    return
                }

                const token = yield* Effect.try({
                    try: () =>
                        signSystemActorClaim(
                            {
                                source: 'runtime-deployment',
                                deliveryId: input.resourceId,
                                aud: 'project',
                            },
                            secret
                        ),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `project activity "${input.kind}" for project ${input.projectId} was not recorded: the system-actor claim could not be signed: ${
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause)
                            }`
                        ).pipe(Effect.as(null as string | null))
                    )
                )
                if (token === null) return

                yield* fromAbortable(
                    (signal) =>
                        services
                            .systemActorClientFor(
                                'project',
                                projectActivityContract,
                                token
                            )
                            .record(input, { signal }),
                    (cause) => cause
                ).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `project activity "${input.kind}" for project ${input.projectId} was not recorded: ${
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause)
                            }`
                        )
                    )
                )
            })
        }
    }
}
