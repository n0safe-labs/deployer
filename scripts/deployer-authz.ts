#!/usr/bin/env -S bun
/**
 * `deployer authz recover --grant-owner <email>` (`SEC-081`).
 *
 * Host-only by construction: it needs the database credentials the host already holds and is not reachable over HTTP.
 * Run it when the last owner is gone (the boot invariant says so) or when the UI cannot be used:
 *
 *   bun run scripts/deployer-authz.ts recover --grant-owner owner@example.com
 *   DATABASE_URL=postgres://… bun run scripts/deployer-authz.ts recover --grant-owner owner@example.com
 *
 * It promotes an EXISTING account; it never creates a user. The change and its audit row commit in one transaction, and
 * the epoch bump makes every running process reload its policy snapshot.
 */
import { layer as pgClientLayer } from '@effect/sql-pg/PgClient'
import * as PgDrizzle from 'drizzle-orm/effect-postgres'
import { eq, sql } from 'drizzle-orm'
import { Effect, Redacted } from 'effect'

import {
    authAuditEvents,
    authzEpoch,
    user,
} from '@deployer/schema/global/identity/index'

import {
    parseAuthzRecoverArgs,
    planOwnerRecovery,
} from '@deployer/shared/core/authz/recovery'

async function main(): Promise<void> {
    const args = parseAuthzRecoverArgs(process.argv.slice(2))
    const url = args.databaseUrl ?? process.env.DATABASE_URL
    if (url === undefined || url.trim() === '') {
        throw new Error(
            'no database URL: pass --database-url or set DATABASE_URL'
        )
    }

    const outcome = await Effect.scoped(
        Effect.gen(function* () {
            const db = yield* PgDrizzle.makeWithDefaults()
            const [account] = yield* db
                .select({
                    id: user.id,
                    email: user.email,
                    role: user.role,
                    banned: user.banned,
                })
                .from(user)
                .where(eq(user.email, args.email))
                .limit(1)

            const plan = planOwnerRecovery(
                account === undefined
                    ? null
                    : {
                          id: account.id,
                          email: account.email,
                          role: account.role,
                          banned: account.banned ?? false,
                      }
            )

            if (plan.kind === 'missing') return 'missing' as const
            if (plan.kind === 'already-owner') return 'already-owner' as const

            yield* db.transaction((tx) =>
                Effect.gen(function* () {
                    yield* tx
                        .update(user)
                        .set({
                            role: 'superAdmin',
                            banned: false,
                            banReason: null,
                        })
                        .where(eq(user.id, plan.id))
                    yield* tx
                        .insert(authzEpoch)
                        .values({ id: 'global', value: 2 })
                        .onConflictDoUpdate({
                            target: authzEpoch.id,
                            set: {
                                value: sql`${authzEpoch.value} + 1`,
                                updatedAt: new Date(),
                            },
                        })
                    yield* tx.insert(authAuditEvents).values({
                        action: 'role-change',
                        actorId: null,
                        targetId: plan.id,
                        detail: {
                            source: 'deployer authz recover',
                            to: 'superAdmin',
                            unban: plan.unban,
                        },
                    })
                })
            )
            return { kind: 'granted' as const, unban: plan.unban }
        })
    ).pipe(
        Effect.provide(pgClientLayer({ url: Redacted.make(url) })),
        Effect.runPromise
    )

    if (outcome === 'missing') {
        console.error(
            `no account with email ${args.email}; create it through setup or an invitation first`
        )
        process.exitCode = 1
        return
    }
    if (outcome === 'already-owner') {
        console.log(`${args.email} already holds superAdmin; nothing to do`)
        return
    }
    console.log(
        `granted superAdmin to ${args.email}${outcome.unban ? ' (unbanned)' : ''}; audit row written, epoch bumped`
    )
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
})
