import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { environmentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * ENVIRONMENT PAUSE / RESUME (E03).
 *
 * Pausing an environment is `environments.is_active = false` — the authority
 * every existing deploy gate already reads — plus the stamp
 * (`paused_at`/`paused_by`/`paused_status`, migration 0215) that says when,
 * who and from what status, so resume can restore the status the environment
 * carried before the pause. Running services are untouched: a paused
 * environment refuses NEW deploys and replica scale changes, nothing else.
 *
 * Paths are written relative to the project router's `/projects` prefix
 * (the same convention as the sibling environment contracts in this
 * directory), so the full routes are
 * `POST /projects/{id}/environments/{environmentId}/pause`,
 * `POST /projects/{id}/environments/{environmentId}/resume` and
 * `GET /projects/{id}/environments/{environmentId}/pause` (the read).
 * The standalone router below carries the same `/projects` prefix meta as
 * the aggregate `projectContract`, so a tier-to-tier client bound to this
 * router (`clients.effectFor('project', projectEnvironmentPauseContract)`)
 * addresses the same routes the aggregate mounts.
 */

/** The persisted pause state of one environment, as every procedure answers it. */
export const environmentPauseStateSchema = z.object({
    environmentId: z.uuid(),
    name: z.string(),
    isActive: z.boolean(),
    status: environmentStatusSchema,
    pausedAt: z.string().nullable(),
    pausedBy: z.string().nullable(),
    pausedStatus: z.string().nullable(),
})
export type EnvironmentPauseState = z.output<typeof environmentPauseStateSchema>

/** The environment this state belongs to, addressed by project + environment id. */
export const environmentPauseParamsSchema = z.object({
    id: z.uuid(),
    environmentId: z.uuid(),
})
export type EnvironmentPauseParams = z.output<
    typeof environmentPauseParamsSchema
>

const environmentPauseOps = standard.zod(
    environmentPauseStateSchema,
    'environmentPauseState'
)

/**
 * `POST /projects/{id}/environments/{environmentId}/pause` — pause the
 * environment. Refuses with `environment_already_paused` (in the refusal
 * message) when the environment is already inactive.
 */
export const projectPauseEnvironmentContract = environmentPauseOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/pause`
            )
            .body(z.object({}))
    )
    .output(environmentPauseStateSchema)
    .errors((e) => [
        // 404 unknown project/environment; 409 already paused; 403 without admin.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `POST /projects/{id}/environments/{environmentId}/resume` — resume a paused
 * environment, restoring the status captured at pause time. Refuses with
 * `environment_not_paused` (in the refusal message) when already active.
 */
export const projectResumeEnvironmentContract = environmentPauseOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/resume`
            )
            .body(z.object({}))
    )
    .output(environmentPauseStateSchema)
    .errors((e) => [
        // 404 unknown project/environment; 409 not paused; 403 without admin.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `GET /projects/{id}/environments/{environmentId}/pause` — the pause state
 * as it stands, without writing. This is the read the BFF's `getState`
 * forwards; the two writes above return the same shape after they land.
 */
export const projectGetEnvironmentPauseStateContract = environmentPauseOps
    .read({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/pause`
        )
    )
    .output(environmentPauseStateSchema)
    .errors((e) => [
        // 404 unknown project/environment; 403 without read access.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * The pause router, bound directly by tier-to-tier clients. The primary
 * wires the three individual contracts into the aggregate `projectContract`
 * router (see `docs/feature-wave/E03-A-pause-notes.md`); both surfaces
 * reference the same built procedures above.
 */
export const projectEnvironmentPauseContract = oc
    .meta(openapi({ tags: ['Project'], prefix: '/projects' }))
    .router({
        pause: projectPauseEnvironmentContract,
        resume: projectResumeEnvironmentContract,
        getState: projectGetEnvironmentPauseStateContract,
    })

export type ProjectEnvironmentPauseContract =
    typeof projectEnvironmentPauseContract
