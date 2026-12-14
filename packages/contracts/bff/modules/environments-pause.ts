import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { environmentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * ENVIRONMENT PAUSE / RESUME at the edge (E03).
 *
 * The BFF forwards pause/resume/getState to the project tier's
 * `projectEnvironmentPauseContract`
 * (`POST /projects/{id}/environments/{environmentId}/pause|resume`), which
 * owns the persisted stamp, the typed state conflicts and the audit
 * (config revision + activity). This contract adds no rule of its own: it
 * is the screen-shaped door the dashboard binds through its own client,
 * exactly like search/saved-views, until the primary wires it into the
 * BFF barrel + central router (see the E03-A integration notes).
 *
 * A paused environment refuses new deploys and replica scale changes with
 * the typed code `environment_paused`; running services keep serving.
 * Pausing states that consequence before applying (the dashboard confirm
 * dialog), and resume restores the status captured at pause time.
 */

/** The pause state of one environment, as the project tier answers it. */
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

/** The two ids every procedure addresses: the project and one of its environments. */
export const environmentPauseParamsSchema = z.object({
    projectId: z.uuid(),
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
 * `POST /projects/{projectId}/environments/{environmentId}/pause` — pause
 * the environment. The project tier refuses an already-paused environment
 * with `environment_already_paused` in the refusal message (409).
 */
export const environmentPauseContract = environmentPauseOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.uuid())}/environments/${p('environmentId', z.uuid())}/pause`
            )
            .body(z.object({}))
    )
    .output(environmentPauseStateSchema)
    .errors((e) => [
        // 404 unknown project/environment; 409 already paused; 403 forwarded.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `POST /projects/{projectId}/environments/{environmentId}/resume` — resume
 * a paused environment, restoring its pre-pause status. Refuses an active
 * environment with `environment_not_paused` in the message (409).
 */
export const environmentResumeContract = environmentPauseOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.uuid())}/environments/${p('environmentId', z.uuid())}/resume`
            )
            .body(z.object({}))
    )
    .output(environmentPauseStateSchema)
    .errors((e) => [
        // 404 unknown project/environment; 409 not paused; 403 forwarded.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `GET /projects/{projectId}/environments/{environmentId}/pause` — the
 * current pause state, without writing.
 */
export const environmentPauseGetStateContract = environmentPauseOps
    .read({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/projects/${p('projectId', z.uuid())}/environments/${p('environmentId', z.uuid())}/pause`
        )
    )
    .output(environmentPauseStateSchema)
    .errors((e) => [
        // 404 unknown project/environment; 403 without read access.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/** The BFF pause router the dashboard client binds. */
export const environmentsPauseContract = oc.router({
    pause: environmentPauseContract,
    resume: environmentResumeContract,
    getState: environmentPauseGetStateContract,
})

export type EnvironmentsPauseContract = typeof environmentsPauseContract
