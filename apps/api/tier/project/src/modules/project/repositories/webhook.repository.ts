import { eq, and } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { webhooks } from '@deployer/schema/global/project/deployment'
import { projectStorage } from '@project/core/database/project-db'

import { ProjectConflict } from '../domain/project/project.errors'

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

type WebhookRow = typeof webhooks.$inferSelect

export type WebhookCreateInput = Pick<
    WebhookRow,
    'projectId' | 'sourceType' | 'webhookUrl' | 'secret'
> & {
    serviceId?: string | null
    externalWebhookId?: string | null
    settings?: WebhookRow['settings']
}

export type WebhookUpdateInput = Partial<
    Pick<
        WebhookRow,
        'webhookUrl' | 'externalWebhookId' | 'settings' | 'isActive'
    >
>

/** Drizzle implementation of the webhooks table. No constructor DI: every method reads through `projectStorage`. */
export class WebhookStoreImpl {
    findById(id: string) {
        return projectStorage((db) =>
            Effect.gen(function* () {
                const results = yield* db
                    .select()
                    .from(webhooks)
                    .where(eq(webhooks.id, id))
                    .limit(1)
                return results[0] ?? null
            })
        )
    }

    findByProject(projectId: string) {
        return projectStorage((db) =>
            db.select().from(webhooks).where(eq(webhooks.projectId, projectId))
        )
    }

    create(input: WebhookCreateInput) {
        return Effect.gen(function* () {
            const [row] = yield* projectStorage((db) =>
                db.insert(webhooks).values(input).returning()
            )
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({ reason: 'Failed to create webhook' })
                )
            return row
        })
    }

    update(id: string, input: WebhookUpdateInput) {
        return projectStorage((db) =>
            Effect.gen(function* () {
                const results = yield* db
                    .update(webhooks)
                    .set({ ...input, updatedAt: new Date() })
                    .where(eq(webhooks.id, id))
                    .returning()
                return results[0] ?? null
            })
        )
    }

    updateSecret(id: string, secret: string) {
        return projectStorage((db) =>
            Effect.gen(function* () {
                const results = yield* db
                    .update(webhooks)
                    .set({ secret, updatedAt: new Date() })
                    .where(eq(webhooks.id, id))
                    .returning()
                return results[0] ?? null
            })
        )
    }

    incrementTriggerCount(id: string) {
        return projectStorage((db) =>
            Effect.gen(function* () {
                yield* db
                    .update(webhooks)
                    .set({ lastTriggered: new Date(), updatedAt: new Date() })
                    .where(
                        and(eq(webhooks.id, id), eq(webhooks.isActive, true))
                    )
            })
        )
    }

    delete(id: string) {
        return projectStorage((db) =>
            Effect.gen(function* () {
                yield* db.delete(webhooks).where(eq(webhooks.id, id))
            })
        )
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type WebhookStoreShape = WebhookStoreImpl

/** Effect key = NestJS token. */
export class WebhookStore extends Context.Service<
    WebhookStore,
    WebhookStoreShape
>()('project/WebhookStore') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: WebhookStoreShape = new WebhookStoreImpl()
}
