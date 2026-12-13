import { Context, Effect } from 'effect'

import {
    parseSecretReference,
    type DeclarativeSecretBinding,
    type DeclarativeSecretCreateInput,
    type DeclarativeSecretList,
    type DeclarativeSecretRemoveResult,
} from '@deployer/project-contracts/modules/declarative/index'

import type { Actor } from '@project/core/utils/actor.utils'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project.errors'
import { refuse } from '@/modules/project/project-effects'
import { EnvironmentVariableStore } from '@/modules/project/repositories/environment-variable.repository'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import {
    EnvironmentPaused,
    environmentPausedBlock,
} from '../domain/declarative.errors'
import {
    SecretReferenceRepository,
    type SecretReferenceRecord,
    type SecretReferenceView,
} from '../repositories/secret-reference.repository'

/**
 * The `secret://<name>` registry: NAME → existing sealed variable.
 *
 * A binding is a pointer. Create never accepts or stores a plaintext value
 * (the contract input has no value field): the value lives on the variable
 * row, sealed by its codec, and this service only ever reads its KEY and the
 * environment's name. Remove deletes the binding only — the variable, and any
 * other consumer of it, is untouched. A missing binding at plan/apply time is
 * the plan service's typed `secret_reference_missing` diagnostic.
 */
export class DeclarativeSecretServiceImpl {
    /** Every binding of the project: name, environment name and variable key — never a value. */
    list(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const registry = yield* SecretReferenceRepository
            const rows = yield* registry.listByProject(projectId)
            return {
                items: rows.map((row) => toBinding(row, row.key ?? '')),
            } satisfies DeclarativeSecretList
        })
    }

    /**
     * Bind `name` to an EXISTING variable of this project.
     *
     * The insert is race-safe (`onConflictDoNothing` in the repository): a
     * lost race re-reads the winner — the same binding answers idempotently,
     * a different one is a typed conflict. As a write resolving an
     * environment, creating a binding in a paused environment is refused
     * (`environment_paused`), like apply/matrix writes.
     */
    create(
        projectId: string,
        actor: Actor,
        input: DeclarativeSecretCreateInput
    ) {
        return Effect.gen({ self: this }, function* () {
            if (parseSecretReference(`secret://${input.name}`) === null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Invalid secret name "${input.name}": use lowercase letters, digits, dots, dashes and underscores (max 64).`,
                    })
                )
            }

            const projects = yield* ProjectStore
            const environment = yield* projects.findEnvironmentById(
                input.environmentId
            )
            if (environment === null || environment.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: input.environmentId,
                    })
                )
            }
            if (environmentPausedBlock(environment) !== null) {
                return yield* Effect.fail(
                    new EnvironmentPaused({
                        environmentId: environment.id,
                        name: environment.name,
                    })
                )
            }

            const variables = yield* EnvironmentVariableStore
            const variable = yield* refuse(
                variables.findById(input.environmentId, input.variableId)
            )
            if (variable === null) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: input.variableId,
                    })
                )
            }

            const registry = yield* SecretReferenceRepository
            const created = yield* refuse(
                registry.create({
                    projectId,
                    environmentId: input.environmentId,
                    variableId: input.variableId,
                    name: input.name,
                    description: input.description ?? null,
                    createdBy: actor.userId,
                })
            )
            if (created !== null) {
                return toBinding(created, variable.key, environment.name)
            }

            // Lost the race (or a retry): the winner decides — same pointer is
            // idempotent, a different pointer is a conflict the caller must see.
            const winner = yield* registry.findByName(projectId, input.name)
            if (
                winner !== null &&
                winner.environmentId === input.environmentId &&
                winner.variableId === input.variableId
            ) {
                return toBinding(winner, variable.key, environment.name)
            }
            return yield* Effect.fail(
                new ProjectConflict({
                    reason: `Secret "${input.name}" is already bound in this project; remove the existing binding before rebinding it.`,
                })
            )
        })
    }

    /** Delete the binding only. The sealed variable it pointed at is kept. */
    remove(projectId: string, name: string) {
        return Effect.gen({ self: this }, function* () {
            if (parseSecretReference(`secret://${name}`) === null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Invalid secret name "${name}": use lowercase letters, digits, dots, dashes and underscores (max 64).`,
                    })
                )
            }
            const registry = yield* SecretReferenceRepository
            const removed = yield* refuse(registry.delete(projectId, name))
            if (!removed) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'SecretReference',
                        id: name,
                    })
                )
            }
            return {
                name,
                removed: true,
            } satisfies DeclarativeSecretRemoveResult
        })
    }
}

function toBinding(
    row: SecretReferenceRecord | SecretReferenceView,
    key: string,
    environmentName?: string | null
): DeclarativeSecretBinding {
    return {
        id: row.id,
        name: row.name,
        ref: `secret://${row.name}`,
        environmentId: row.environmentId,
        environmentName:
            environmentName ??
            ('environmentName' in row ? row.environmentName : null),
        variableId: row.variableId,
        key,
        description: row.description,
        createdAt: row.createdAt,
    }
}

/** The service's public surface is exactly the implementation. */
export type DeclarativeSecretServiceShape = DeclarativeSecretServiceImpl

export class DeclarativeSecretService extends Context.Service<
    DeclarativeSecretService,
    DeclarativeSecretServiceShape
>()('project/DeclarativeSecretService') {
    static readonly live: DeclarativeSecretServiceShape =
        new DeclarativeSecretServiceImpl()
}
