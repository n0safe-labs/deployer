/**
 * AppConfigService
 *
 * Reads runtime application configuration from the `app_config` table.
 * Replaces environment variables for settings that should be
 * configurable at runtime (e.g. GitHub OAuth credentials).
 */
import { eq } from 'drizzle-orm'
import { Context, Effect, Option } from 'effect'
import z from 'zod/v4'

import { appConfig } from '@deployer/schema/global/platform/app-config'

import { PlatformControlStore } from '../platform-control/platform-control.store'
import { PlatformDatabasePort, storage } from '../database/storage'

export type GitHubOAuthConfig = {
    clientId: string
    clientSecret: string
}

export type GitHubWebhookConfig = {
    webhookSecret: string
}

const githubOAuthSchema = z.object({
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
})
const githubWebhookSchema = z.object({ webhookSecret: z.string().min(1) })

const describeCause = (err: unknown): string =>
    err instanceof Error
        ? err.cause instanceof Error
            ? err.cause.message
            : err.message
        : String(err)

export type AppConfigServiceShape = {
    /** The stored GitHub OAuth app credentials, or null when unset, malformed or unreadable (logged, never failed). */
    readonly getGitHubOAuthConfig: () => Effect.Effect<
        GitHubOAuthConfig | null,
        never,
        PlatformDatabasePort
    >
    /** The stored GitHub webhook secret, or null when unset, malformed or unreadable (logged, never failed). */
    readonly getGitHubWebhookConfig: () => Effect.Effect<
        GitHubWebhookConfig | null,
        never,
        PlatformDatabasePort
    >
}

export class AppConfigService extends Context.Service<
    AppConfigService,
    AppConfigServiceShape
>()('shared/AppConfigService') {
    static readonly live = class AppConfigServiceImpl implements AppConfigServiceShape {
        /** One JSON value of the `app_config` KV table, validated by `schema`. */
        private readJson<T>(
            key: string,
            label: string,
            schema: z.ZodType<T>
        ): Effect.Effect<T | null, never, PlatformDatabasePort> {
            return Effect.gen(function* () {
                const platform = yield* Effect.serviceOption(
                    PlatformControlStore
                )
                let value: string | null | undefined
                if (Option.isSome(platform)) {
                    const row = yield* platform.value.getConfig(key).pipe(
                        Effect.catch((err: unknown) =>
                            Effect.logWarning(
                                `Failed to load ${label}: ${describeCause(err)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                    value = row?.value
                } else {
                    const database = yield* PlatformDatabasePort
                    const rows = yield* storage(database, (db) =>
                        db
                            .select()
                            .from(appConfig)
                            .where(eq(appConfig.key, key))
                            .limit(1)
                    ).pipe(
                        Effect.catch((err: unknown) =>
                            Effect.logWarning(
                                `Failed to load ${label}: ${describeCause(err)}`
                            ).pipe(Effect.as([] as { value: string | null }[]))
                        )
                    )
                    value = rows[0]?.value
                }
                if (!value) return null
                const raw = yield* Effect.try({
                    try: () => JSON.parse(value) as unknown,
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((err: unknown) =>
                        Effect.logWarning(
                            `Failed to load ${label}: ${describeCause(err)}`
                        ).pipe(Effect.as(null))
                    )
                )
                if (raw === null) return null
                const parsed = schema.safeParse(raw)
                return parsed.success ? parsed.data : null
            })
        }

        getGitHubOAuthConfig(): ReturnType<
            AppConfigServiceShape['getGitHubOAuthConfig']
        > {
            return this.readJson(
                'github_oauth',
                'GitHub OAuth config',
                githubOAuthSchema
            )
        }

        getGitHubWebhookConfig(): ReturnType<
            AppConfigServiceShape['getGitHubWebhookConfig']
        > {
            return this.readJson(
                'github_webhook',
                'GitHub webhook config',
                githubWebhookSchema
            )
        }
    }
}
