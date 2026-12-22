import { Context, Effect } from 'effect'

import type { EnvironmentPauseState } from '@deployer/project-contracts/modules/project/environments/pause'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { recordConfigRevision } from '@/modules/config-history/record'

import {
    EnvironmentStateConflict,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { ProjectStore } from '../../repositories/project.repository'
import { assertProjectAccess } from '../project-access'

import type { EnvironmentUpdateInput } from '../../repositories/project.repository.types'

/**
 * E03 — environment pause / resume.
 *
 * Pausing is `isActive = false` (the authority every deploy gate already
 * reads) plus the stamp in `paused_at`/`paused_by`/`paused_status`: when it
 * happened, who did it, and the status to restore on resume. Running
 * services are untouched — a paused environment refuses new deploys and
 * replica scale changes (the runtime gates), nothing else. The consequence
 * is stated before the write lands: in the activity detail here and in the
 * dashboard confirm dialog.
 *
 * Audit is two writes after the state write, and either failing fails the
 * request (the `recordConfigRevision` precedent): a config revision for the
 * environment and an activity-feed entry (`environment_paused` /
 * `environment_resumed`).
 */

/** The consequence sentence, stated before a pause is applied and carried into the audit detail. */
export const ENVIRONMENT_PAUSE_CONSEQUENCE =
    'Running services keep serving. New deployments and replica scale changes are refused until this environment is resumed.'

/** The resume counterpart of {@link ENVIRONMENT_PAUSE_CONSEQUENCE}. */
export function environmentResumeConsequence(name: string): string {
    return `Environment '${name}' resumed; new deployments and replica scale changes are allowed again.`
}

const ENVIRONMENT_STATUSES = [
    'healthy',
    'updating',
    'error',
    'pending',
    'inactive',
] as const

type EnvironmentStatus = EnvironmentPauseState['status']

function isEnvironmentStatus(value: string): value is EnvironmentStatus {
    return (ENVIRONMENT_STATUSES as readonly string[]).includes(value)
}

/** The row facts a transition reads. `pausedAt` may be a Date (repository row) or already ISO (transformed/faked rows). */
export type EnvironmentPauseSnapshot = {
    readonly id: string
    readonly name: string
    readonly isActive: boolean
    readonly status: string
    readonly pausedAt?: Date | string | null
    readonly pausedBy?: string | null
    readonly pausedStatus?: string | null
}

function pausedAtIso(value: Date | string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    return value instanceof Date ? value.toISOString() : value
}

/** One environment row → the contract pause state. `transformEnvironment` spreads the row, so the stamp arrives as a Date here. */
export function toEnvironmentPauseState(
    environment: EnvironmentPauseSnapshot
): EnvironmentPauseState {
    return {
        environmentId: environment.id,
        name: environment.name,
        isActive: environment.isActive,
        status: isEnvironmentStatus(environment.status)
            ? environment.status
            : 'pending',
        pausedAt: pausedAtIso(environment.pausedAt),
        pausedBy: environment.pausedBy ?? null,
        pausedStatus: environment.pausedStatus ?? null,
    }
}

/**
 * The status resume restores: the one captured at pause time. A captured
 * `inactive` (or none — a legacy toggle pause took no stamp) derives instead:
 * the current status when it is not itself the paused marker, else `pending`
 * (the status service recomputes the truth from live deployments afterwards).
 */
export function restoredStatusAfterResume(
    environment: EnvironmentPauseSnapshot
): EnvironmentStatus {
    if (
        environment.pausedStatus !== null &&
        environment.pausedStatus !== undefined &&
        environment.pausedStatus !== 'inactive' &&
        isEnvironmentStatus(environment.pausedStatus)
    ) {
        return environment.pausedStatus
    }
    return isEnvironmentStatus(environment.status) &&
        environment.status !== 'inactive'
        ? environment.status
        : 'pending'
}

export type EnvironmentPauseTransition =
    | {
          readonly ok: true
          readonly patch: EnvironmentUpdateInput
          readonly state: EnvironmentPauseState
      }
    | {
          readonly ok: false
          readonly code: 'environment_already_paused'
          readonly reason: string
      }

/** Pure pause decision: the patch to write, or the typed refusal. */
export function pauseTransition(
    environment: EnvironmentPauseSnapshot,
    requesterId: string,
    now: Date = new Date()
): EnvironmentPauseTransition {
    if (!environment.isActive) {
        return {
            ok: false,
            code: 'environment_already_paused',
            reason: `Environment '${environment.name}' is already paused`,
        }
    }
    const patch: EnvironmentUpdateInput = {
        isActive: false,
        status: 'inactive',
        pausedAt: now,
        pausedBy: requesterId,
        pausedStatus: environment.status as EnvironmentPauseState['status'],
    }
    return {
        ok: true,
        patch,
        state: {
            environmentId: environment.id,
            name: environment.name,
            isActive: false,
            status: 'inactive',
            pausedAt: now.toISOString(),
            pausedBy: requesterId,
            pausedStatus: environment.status,
        },
    }
}

export type EnvironmentResumeTransition =
    | {
          readonly ok: true
          readonly patch: EnvironmentUpdateInput
          readonly state: EnvironmentPauseState
      }
    | {
          readonly ok: false
          readonly code: 'environment_not_paused'
          readonly reason: string
      }

/** Pure resume decision: restore the pre-pause status and clear the stamp, or the typed refusal. */
export function resumeTransition(
    environment: EnvironmentPauseSnapshot
): EnvironmentResumeTransition {
    if (environment.isActive) {
        return {
            ok: false,
            code: 'environment_not_paused',
            reason: `Environment '${environment.name}' is not paused`,
        }
    }
    const restored = restoredStatusAfterResume(environment)
    const patch: EnvironmentUpdateInput = {
        isActive: true,
        status: restored,
        pausedAt: null,
        pausedBy: null,
        pausedStatus: null,
    }
    return {
        ok: true,
        patch,
        state: {
            environmentId: environment.id,
            name: environment.name,
            isActive: true,
            status: restored,
            pausedAt: null,
            pausedBy: null,
            pausedStatus: null,
        },
    }
}

class EnvironmentPauseServiceImpl {
    /** The pause state as it stands, without writing. Read access proves the project; the row must belong to it. */
    getState(projectId: string, environmentId: string, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const environment = yield* this.loadEnvironment(
                projectId,
                environmentId
            )
            return toEnvironmentPauseState(environment)
        })
    }

    /**
     * Pause: admin access, capture the current status, stamp the pause.
     * Already inactive is the typed `environment_already_paused` conflict —
     * its public message carries the literal code for clients that switch
     * on the sentence.
     */
    pause(projectId: string, environmentId: string, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const environment = yield* this.loadEnvironment(
                projectId,
                environmentId
            )
            const transition = pauseTransition(
                environment,
                requesterId,
                new Date()
            )
            if (!transition.ok) {
                return yield* Effect.fail(
                    new EnvironmentStateConflict({
                        code: transition.code,
                        reason: transition.reason,
                    })
                )
            }
            const updated = yield* this.writePatch(
                environmentId,
                transition.patch
            )
            yield* recordConfigRevision(
                'environment',
                environmentId,
                requesterId
            )
            const recorder = yield* ActivityRecorder
            yield* recorder.record({
                projectId,
                actorKind: 'user',
                actorId: requesterId,
                kind: 'environment_paused',
                resourceKind: 'environment',
                resourceId: environmentId,
                resourceLabel: environment.name,
                href: '/settings/environments',
                detail: ENVIRONMENT_PAUSE_CONSEQUENCE,
            })
            return toEnvironmentPauseState(updated)
        })
    }

    /** Resume: admin access, restore the captured status, clear the stamp. Active is the typed `environment_not_paused` conflict. */
    resume(projectId: string, environmentId: string, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const environment = yield* this.loadEnvironment(
                projectId,
                environmentId
            )
            const transition = resumeTransition(environment)
            if (!transition.ok) {
                return yield* Effect.fail(
                    new EnvironmentStateConflict({
                        code: transition.code,
                        reason: transition.reason,
                    })
                )
            }
            const updated = yield* this.writePatch(
                environmentId,
                transition.patch
            )
            yield* recordConfigRevision(
                'environment',
                environmentId,
                requesterId
            )
            const recorder = yield* ActivityRecorder
            yield* recorder.record({
                projectId,
                actorKind: 'user',
                actorId: requesterId,
                kind: 'environment_resumed',
                resourceKind: 'environment',
                resourceId: environmentId,
                resourceLabel: environment.name,
                href: '/settings/environments',
                detail: environmentResumeConsequence(environment.name),
            })
            return toEnvironmentPauseState(updated)
        })
    }

    /** The environment row, or the typed not-found when it is not this project's. */
    private loadEnvironment(projectId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ProjectStore
            const environment = yield* store.findEnvironmentById(environmentId)
            if (environment?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            return environment
        })
    }

    private writePatch(environmentId: string, patch: EnvironmentUpdateInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ProjectStore
            const updated = yield* store.updateEnvironment(environmentId, patch)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            return updated
        })
    }
}

export type EnvironmentPauseServiceShape = EnvironmentPauseServiceImpl

/** Effect key = NestJS token; registered by the primary in `project.module.ts` (see the E03-A notes). */
export class EnvironmentPauseService extends Context.Service<
    EnvironmentPauseService,
    EnvironmentPauseServiceShape
>()('project/EnvironmentPauseService') {
    static readonly live: EnvironmentPauseServiceShape =
        new EnvironmentPauseServiceImpl()
}
