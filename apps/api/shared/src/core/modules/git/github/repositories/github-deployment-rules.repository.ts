/**
 * GitHub Deployment Rules Repository
 *
 * PURPOSE: Database access layer for GitHub deployment rules
 *
 * RESPONSIBILITIES:
 * - All database queries for GitHub-specific deployment rules
 * - Raw data retrieval and persistence
 * - No business logic or transformations
 *
 * PATTERN: Repository Pattern
 * - Encapsulates all data access for GitHub deployment rules
 * - Returns raw database entities
 * - Used by service layer
 */

import { eq, and, desc } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { githubDeploymentRules } from '@deployer/schema/global/fleet/github-provider'

import {
    storage,
    type DatabasePort,
    type StorageFailure,
} from '../../../database/storage'
// Type inference from schema
type GithubDeploymentRule = typeof githubDeploymentRules.$inferSelect
type GithubDeploymentRuleInsert = typeof githubDeploymentRules.$inferInsert

/** The last match a rule saw; the evaluator writes it after choosing an action. */
export type GithubDeploymentRuleTriggerState = NonNullable<
    GithubDeploymentRule['triggerState']
>

export type GithubDeploymentRulesRepositoryShape = {
    readonly findById: (
        id: string
    ) => Effect.Effect<GithubDeploymentRule | null, StorageFailure>
    readonly findByProjectAndEvent: (
        projectId: string,
        event: string
    ) => Effect.Effect<GithubDeploymentRule[], StorageFailure>
    readonly findByProjectId: (
        projectId: string
    ) => Effect.Effect<GithubDeploymentRule[], StorageFailure>
    readonly findActiveByProjectId: (
        projectId: string
    ) => Effect.Effect<GithubDeploymentRule[], StorageFailure>
    readonly create: (
        data: GithubDeploymentRuleInsert
    ) => Effect.Effect<GithubDeploymentRule, StorageFailure>
    readonly update: (
        projectId: string,
        id: string,
        data: Partial<GithubDeploymentRuleInsert>
    ) => Effect.Effect<GithubDeploymentRule | null, StorageFailure>
    /** Record the last event a rule matched (no business decision here). */
    readonly recordTriggerState: (
        id: string,
        state: GithubDeploymentRuleTriggerState
    ) => Effect.Effect<void, StorageFailure>
    readonly delete: (
        projectId: string,
        id: string
    ) => Effect.Effect<boolean, StorageFailure>
}

export class GithubDeploymentRulesRepository extends Context.Service<
    GithubDeploymentRulesRepository,
    GithubDeploymentRulesRepositoryShape
>()('shared/GithubDeploymentRulesRepository') {
    /**
     * The pool is the only collaborator, so it is a constructor argument: the
     * shape's channel is `StorageFailure` alone.
     */
    static readonly live = class GithubDeploymentRulesRepositoryImpl implements GithubDeploymentRulesRepositoryShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >
        ) {}

        /** Find a GitHub deployment rule by ID. */
        findById(
            id: string
        ): Effect.Effect<GithubDeploymentRule | null, StorageFailure> {
            const { database } = this
            return Effect.logDebug(
                `Finding GitHub deployment rule by ID: ${id}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        const [rule] = yield* db
                            .select()
                            .from(githubDeploymentRules)
                            .where(eq(githubDeploymentRules.id, id))
                            .limit(1)

                        return rule ?? null
                    }))
                )
            )
        }

        /** Find rules by project ID and event. */
        findByProjectAndEvent(
            projectId: string,
            event: string
        ): Effect.Effect<GithubDeploymentRule[], StorageFailure> {
            const { database } = this
            return Effect.logDebug(
                `Finding GitHub deployment rules for project ${projectId} and event ${event}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        return yield* db
                            .select()
                            .from(githubDeploymentRules)
                            .where(
                                and(
                                    eq(
                                        githubDeploymentRules.projectId,
                                        projectId
                                    ),
                                    eq(githubDeploymentRules.event, event)
                                )
                            )
                    }))
                )
            )
        }

        /** Find all rules for a project. */
        findByProjectId(
            projectId: string
        ): Effect.Effect<GithubDeploymentRule[], StorageFailure> {
            const { database } = this
            return Effect.logDebug(
                `Finding all GitHub deployment rules for project: ${projectId}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        return yield* db
                            .select()
                            .from(githubDeploymentRules)
                            .where(
                                eq(githubDeploymentRules.projectId, projectId)
                            )
                            .orderBy(desc(githubDeploymentRules.priority))
                    }))
                )
            )
        }

        /** Find active rules for a project, ordered by priority. */
        findActiveByProjectId(
            projectId: string
        ): Effect.Effect<GithubDeploymentRule[], StorageFailure> {
            const { database } = this
            return Effect.logDebug(
                `Finding active GitHub deployment rules for project: ${projectId}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        return yield* db
                            .select()
                            .from(githubDeploymentRules)
                            .where(
                                and(
                                    eq(
                                        githubDeploymentRules.projectId,
                                        projectId
                                    ),
                                    eq(githubDeploymentRules.isActive, true)
                                )
                            )
                            .orderBy(desc(githubDeploymentRules.priority))
                    }))
                )
            )
        }

        /** Create a new GitHub deployment rule. */
        create(
            data: GithubDeploymentRuleInsert
        ): Effect.Effect<GithubDeploymentRule, StorageFailure> {
            const { database } = this
            return Effect.logInfo(
                `Creating GitHub deployment rule: ${data.name}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        const [rule] = yield* db
                            .insert(githubDeploymentRules)
                            .values(data)
                            .returning()

                        if (!rule) {
                            return yield* Effect.fail(new Error('Failed to create GitHub deployment rule'))
                        }

                        return rule
                    }))
                )
            )
        }

        /** Update a GitHub deployment rule. */
        update(
            projectId: string,
            id: string,
            data: Partial<GithubDeploymentRuleInsert>
        ): Effect.Effect<GithubDeploymentRule | null, StorageFailure> {
            const { database } = this
            return Effect.logInfo(
                `Updating GitHub deployment rule: ${id}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        const [rule] = yield* db
                            .update(githubDeploymentRules)
                            .set({
                                ...data,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(githubDeploymentRules.id, id),
                                    eq(
                                        githubDeploymentRules.projectId,
                                        projectId
                                    )
                                )
                            )
                            .returning()

                        return rule ?? null
                    }))
                )
            )
        }

        /** Record the last event a rule matched. */
        recordTriggerState(
            id: string,
            state: GithubDeploymentRuleTriggerState
        ): Effect.Effect<void, StorageFailure> {
            const { database } = this
            return Effect.logDebug(
                `Recording trigger state for deployment rule: ${id}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        yield* db
                            .update(githubDeploymentRules)
                            .set({ triggerState: state })
                            .where(eq(githubDeploymentRules.id, id))
                    }))
                ),
                Effect.asVoid
            )
        }

        /** Delete a GitHub deployment rule inside its project. */
        delete(
            projectId: string,
            id: string
        ): Effect.Effect<boolean, StorageFailure> {
            const { database } = this
            return Effect.logInfo(
                `Deleting GitHub deployment rule: ${id}`
            ).pipe(
                Effect.andThen(
                    storage(database, (db) => Effect.gen(function* () {
                        const result = yield* db
                            .delete(githubDeploymentRules)
                            .where(
                                and(
                                    eq(githubDeploymentRules.id, id),
                                    eq(
                                        githubDeploymentRules.projectId,
                                        projectId
                                    )
                                )
                            )

                        return result.rowCount ? result.rowCount > 0 : false
                    }))
                )
            )
        }
    }
}
