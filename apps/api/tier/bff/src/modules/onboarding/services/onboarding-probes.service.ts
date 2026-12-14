import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import { apiServiceUrl } from '@deployer/env'
import { user } from '@deployer/schema/global/identity/auth'
import { alertEvaluatorState } from '@deployer/schema/global/platform/alert-evaluator'
import { metricIngestState } from '@deployer/schema/global/platform/metric-sample'
import { schemaVersion } from '@deployer/schema/global/platform/schema-version'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type { OnboardingProbes, ProbeOutcome } from '../onboarding.ports'

const PROBE_TIMEOUT_MS = 3_000
/** A worker heartbeat older than this is evidence the worker is not running. */
const WORKER_FRESHNESS_MS = 10 * 60_000

const pass = (evidence: string): ProbeOutcome => ({
    status: 'pass',
    evidence,
})
const fail = (evidence: string): ProbeOutcome => ({
    status: 'fail',
    evidence,
})
const unknown = (evidence: string): ProbeOutcome => ({
    status: 'unknown',
    evidence,
})

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** GET `url` with a timeout signal; a transport failure is the answer. */
async function probeHttp(
    url: string
): Promise<{ readonly status: number; readonly ok: boolean } | null> {
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
            redirect: 'follow',
        })
        return { status: response.status, ok: response.ok }
    } catch {
        return null
    }
}

class OnboardingProbesImpl implements OnboardingProbes {
    apiReady(): ReturnType<OnboardingProbes['apiReady']> {
        return Effect.promise(async () => {
            const url = `${apiServiceUrl('health')}/health/ready`
            const answered = await probeHttp(url)
            if (answered === null) {
                return fail(`the API readiness probe at ${url} did not answer`)
            }
            return answered.ok
                ? pass(`GET ${url} answered HTTP ${String(answered.status)}`)
                : fail(
                      `GET ${url} answered HTTP ${String(answered.status)} (not ready)`
                  )
        })
    }

    database(): ReturnType<OnboardingProbes['database']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const pinged = yield* storage(database, (db) =>
                db.execute(sql`SELECT 1`)
            ).pipe(
                Effect.match({
                    onFailure: () => false,
                    onSuccess: () => true,
                })
            )
            if (!pinged) {
                return fail('SELECT 1 against the platform database failed')
            }
            const versions = yield* storage(database, (db) =>
                db
                    .select({ schemaVersion: schemaVersion.schemaVersion })
                    .from(schemaVersion)
                    .limit(5)
            ).pipe(
                Effect.match({
                    onFailure: () => null,
                    onSuccess: (rows) => rows,
                })
            )
            if (versions === null) {
                return pass(
                    'SELECT 1 answered; the migration state could not be read, so migrated is unknown'
                )
            }
            if (versions.length === 0) {
                return pass(
                    'SELECT 1 answered; no schema_version row reports a migration state, so migrated is unknown'
                )
            }
            const reported = versions
                .map((row) => row.schemaVersion)
                .filter((value, index, all) => all.indexOf(value) === index)
                .join(', ')
            return pass(`SELECT 1 answered; schema_version reports ${reported}`)
        })
    }

    ingressDashboard(): ReturnType<OnboardingProbes['ingressDashboard']> {
        return Effect.promise(async () => {
            const configured = process.env.DASHBOARD_URL?.trim() ?? ''
            if (configured === '') {
                return unknown(
                    'DASHBOARD_URL is not configured, so there is no dashboard address to probe through the ingress'
                )
            }
            let url: string
            try {
                url = new URL(configured).toString()
            } catch {
                return unknown(
                    `DASHBOARD_URL is not a valid URL (${configured}), so the ingress probe cannot run`
                )
            }
            const answered = await probeHttp(url)
            if (answered === null) {
                return fail(
                    `GET ${url} did not answer through the ingress within ${String(PROBE_TIMEOUT_MS)}ms`
                )
            }
            return answered.status < 500
                ? pass(
                      `GET ${url} answered HTTP ${String(answered.status)} through the ingress`
                  )
                : fail(
                      `GET ${url} answered HTTP ${String(answered.status)} through the ingress`
                  )
        })
    }

    firstAdmin(): ReturnType<OnboardingProbes['firstAdmin']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select({ id: user.id })
                    .from(user)
                    .where(
                        and(
                            eq(user.role, 'superAdmin'),
                            or(eq(user.banned, false), isNull(user.banned))
                        )
                    )
                    .limit(1)
            ).pipe(
                Effect.match({
                    onFailure: (error) =>
                        unknown(
                            `the user table could not be read (${messageOf(error)}), so first-admin sign-in cannot be verified without guessing a credential`
                        ),
                    onSuccess: (value) => value,
                })
            )
            if (typeof rows === 'string') return rows
            const first: { readonly id: string } | undefined = Array.isArray(
                rows
            )
                ? rows[0]
                : undefined
            if (first === undefined) {
                return fail(
                    'no active superAdmin user row exists; nobody can sign in as the first admin'
                )
            }
            return pass(
                `an active superAdmin account exists (${first.id}); sign-in itself is verified by the session you are holding, never by guessing a credential`
            )
        })
    }

    backgroundWorkers(): ReturnType<OnboardingProbes['backgroundWorkers']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const now = Date.now()
            const fresh = (at: Date | null): boolean =>
                at !== null && now - at.getTime() <= WORKER_FRESHNESS_MS

            const sampler = yield* storage(database, (db) =>
                db
                    .select({ lastSuccessAt: metricIngestState.lastSuccessAt })
                    .from(metricIngestState)
                    .where(eq(metricIngestState.id, 'default'))
                    .limit(1)
            ).pipe(
                Effect.match({
                    onFailure: () => null,
                    onSuccess: (rows) => rows[0]?.lastSuccessAt ?? null,
                })
            )
            const evaluator = yield* storage(database, (db) =>
                db
                    .select({
                        lastSuccessAt: alertEvaluatorState.lastSuccessAt,
                    })
                    .from(alertEvaluatorState)
                    .where(eq(alertEvaluatorState.id, 'default'))
                    .limit(1)
            ).pipe(
                Effect.match({
                    onFailure: () => null,
                    onSuccess: (rows) => rows[0]?.lastSuccessAt ?? null,
                })
            )

            if (fresh(sampler) || fresh(evaluator)) {
                const parts: string[] = []
                if (fresh(sampler))
                    parts.push(
                        `metric sampler succeeded at ${sampler?.toISOString() ?? 'never'}`
                    )
                if (fresh(evaluator))
                    parts.push(
                        `alert evaluator succeeded at ${evaluator?.toISOString() ?? 'never'}`
                    )
                return pass(parts.join('; '))
            }
            if (sampler !== null || evaluator !== null) {
                return fail(
                    `worker heartbeats are stale (metric sampler last success ${sampler?.toISOString() ?? 'never'}, alert evaluator last success ${evaluator?.toISOString() ?? 'never'})`
                )
            }
            return unknown(
                'no worker heartbeat row (metric sampler or alert evaluator) has recorded a success yet'
            )
        })
    }
}

export class OnboardingProbesService {
    static readonly live = OnboardingProbesImpl
}
