import { readFile } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import { historyLine } from '@deployer/deployer-config/declarative/history'
import { parseDeclarativeYaml } from '@deployer/deployer-config/declarative/yaml'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { BffEffectClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

/**
 * Views of the BFF declarative contract
 * (`@deployer/bff-contracts` `modules/declarative`, backed by the project
 * contract's schemas). Field names match the contract exactly; the shapes are
 * declared here because the CLI must render them without depending on the
 * project contract package.
 */
export type DeclarativeDiagnosticView = {
    readonly path: string
    readonly code: string
    readonly message: string
    readonly severity: 'error' | 'warning' | 'info'
}

export type DeclarativePlanSummaryView = {
    readonly create: number
    readonly update: number
    readonly unchanged: number
    readonly remove: number
    readonly manual: number
    readonly errors: number
}

export type DeclarativeIssueView = {
    readonly path: string
    readonly message: string
    readonly severity: 'error' | 'warning' | 'info'
}

/**
 * One planned change. `from`/`to` are carried in `data` (--json) exactly as
 * the backend redacted them, but the human rendering prints field NAMES only:
 * a printed value could be a secret the backend did not redact in this field.
 */
export type DeclarativePlanChangeView = {
    readonly entity: string
    readonly name: string
    readonly action: string
    readonly fields: readonly {
        readonly field: string
        readonly from?: unknown
        readonly to?: unknown
    }[]
}

export type DeclarativeSecretReferenceView = {
    readonly name: string
    readonly ref: string
    readonly hash: string | null
    readonly present: boolean
    readonly usedBy: readonly string[]
}

export type DeclarativePlanView = {
    readonly projectId: string
    readonly manifestHash: string
    readonly planHash: string
    readonly noop: boolean
    readonly summary: DeclarativePlanSummaryView
    readonly changes: readonly DeclarativePlanChangeView[]
    readonly issues: readonly DeclarativeIssueView[]
    readonly resolvedConfig: unknown
    readonly dynamicEnvironment: readonly {
        readonly service: string
        readonly key: string
        readonly template: string
    }[]
    readonly preview: unknown
    readonly diagnostics: readonly DeclarativeDiagnosticView[]
    readonly secretReferences: readonly DeclarativeSecretReferenceView[]
    readonly plannedAt: string
}

export type DeclarativeApplyView = {
    readonly projectId: string
    readonly manifestHash: string
    readonly planHash: string
    readonly appliedAt: string
    readonly applied: readonly {
        readonly entity: string
        readonly name: string
        readonly action: string
    }[]
    readonly skipped: readonly {
        readonly name: string
        readonly reason: string
    }[]
    readonly issues: readonly DeclarativeIssueView[]
    readonly diagnostics: readonly DeclarativeDiagnosticView[]
}

export type DeclarativeDriftView = {
    readonly projectId: string
    readonly managed: boolean
    readonly appliedAt: string | null
    readonly manifestHash: string | null
    readonly drifted: boolean
    readonly changes: readonly {
        readonly entity: string
        readonly name: string
        readonly action: string
        readonly fields: readonly string[]
    }[]
    readonly diagnostics: readonly DeclarativeDiagnosticView[]
    readonly secretDrift: readonly {
        readonly name: string
        readonly ref: string
        readonly changed: boolean
        readonly hash: string | null
    }[]
}

export type DeclarativeHistoryEntryView = {
    readonly id: string
    readonly projectId: string
    readonly operation: 'plan' | 'apply'
    readonly status: 'planned' | 'running' | 'applied' | 'refused' | 'failed'
    readonly actorId: string | null
    readonly actorName: string | null
    readonly manifestHash: string
    readonly planHash: string
    readonly expectedPlanHash: string | null
    readonly summary: DeclarativePlanSummaryView
    readonly changes: readonly DeclarativePlanChangeView[]
    readonly diagnostics: readonly DeclarativeDiagnosticView[]
    readonly secretReferences: readonly {
        readonly name: string
        readonly ref: string
        readonly hash: string | null
        readonly present: boolean
    }[]
    readonly createdAt: string
}

export type DeclarativeHistoryView = {
    readonly items: readonly DeclarativeHistoryEntryView[]
    readonly total: number
}

export type DeclarativePlanOptions = {
    readonly file: string
    readonly project: string
    readonly environment?: string
}

export type DeclarativeApplyOptions = DeclarativePlanOptions & {
    readonly yes: boolean
    /**
     * The hash of a plan the caller already approved (`deployer plan` output).
     * When absent the service plans first, asks `confirm`, and applies the
     * hash that plan returned; when present it is passed straight through and
     * the backend refuses it if the diff has moved.
     */
    readonly planHash?: string
    readonly confirm: (plan: DeclarativePlanView) => Promise<boolean>
}

export type DeclarativeDriftOptions = {
    readonly project: string
}

export type DeclarativeHistoryOptions = DeclarativeDriftOptions & {
    readonly limit: number
    readonly offset: number
    readonly operation?: 'plan' | 'apply'
}

export type DeclarativeCommandServiceShape = {
    readonly plan: (
        options: DeclarativePlanOptions
    ) => Effect.Effect<
        CommandResult<DeclarativePlanView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly apply: (
        options: DeclarativeApplyOptions
    ) => Effect.Effect<
        CommandResult<DeclarativeApplyView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly drift: (
        options: DeclarativeDriftOptions
    ) => Effect.Effect<
        CommandResult<DeclarativeDriftView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly history: (
        options: DeclarativeHistoryOptions
    ) => Effect.Effect<
        CommandResult<DeclarativeHistoryView>,
        CommandError,
        BffClient | CredentialStore
    >
}

function formatDiagnostic(diagnostic: DeclarativeDiagnosticView): string {
    return `${diagnostic.path}: ${diagnostic.message} [${diagnostic.code}]`
}

function diagnosticsHint(
    diagnostics: readonly DeclarativeDiagnosticView[]
): string | undefined {
    if (diagnostics.length === 0) return undefined
    return diagnostics.map(formatDiagnostic).join('\n')
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Read and parse the declarative file locally. YAML diagnostics are a typed
 * local failure: no network call is made for a file that does not parse, and
 * the file's contents are never echoed into the error.
 */
function readDeclarativeDocument(
    file: string
): Effect.Effect<unknown, CommandError> {
    return Effect.gen(function* () {
        const text = yield* Effect.tryPromise({
            try: (signal) => readFile(file, { encoding: 'utf8', signal }),
            catch: (error: unknown) =>
                new CliError({
                    code: 'CONFIG_FILE',
                    exitCode: 1,
                    reason:
                        error instanceof Error
                            ? `could not read ${file}: ${error.message}`
                            : `could not read ${file}`,
                    cause: error,
                }),
        })
        const parsed = parseDeclarativeYaml(text)
        const errors = parsed.diagnostics.filter(
            (diagnostic) => diagnostic.severity === 'error'
        )
        if (errors.length > 0) {
            return yield* new CliError({
                code: 'DECLARATIVE_INVALID',
                exitCode: 2,
                reason: 'the declarative file is invalid',
                details: { diagnostics: parsed.diagnostics },
                hint: diagnosticsHint(parsed.diagnostics),
            })
        }
        return parsed.value
    })
}

/**
 * The backend addresses a project by UUID. A `--project` that already is a
 * UUID is used directly; a name is resolved through the paginated project
 * list (the same walk the old deploy-config flow uses), failing loudly on
 * zero or several matches instead of guessing.
 */
function resolveProjectId(
    client: BffEffectClient,
    projectRef: string
): Effect.Effect<string, CommandError> {
    if (UUID_PATTERN.test(projectRef)) return Effect.succeed(projectRef)
    return Effect.gen(function* () {
        const matches: { id: string; name: string }[] = []
        let offset = 0
        for (;;) {
            const page = yield* client.projects.list({
                query: { limit: 100, offset },
            })
            for (const project of page.items) {
                if (project.name === projectRef) {
                    matches.push({ id: project.id, name: project.name })
                }
            }
            offset += page.items.length
            if (offset >= page.total || page.items.length === 0) break
        }
        const [first] = matches
        if (first === undefined) {
            return yield* new CliError({
                code: 'PROJECT_NOT_FOUND',
                exitCode: 1,
                reason: `project "${projectRef}" was not found`,
                hint: 'Pass --project <uuid|name> for a project you can access.',
            })
        }
        if (matches.length > 1) {
            return yield* new CliError({
                code: 'PROJECT_AMBIGUOUS',
                exitCode: 1,
                reason: `project "${projectRef}" matches ${String(matches.length)} projects`,
                details: { matches },
                hint: 'Pass --project <uuid> to choose one.',
            })
        }
        return first.id
    })
}

function isStalePlanRefusal(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const code = 'code' in error ? error.code : undefined
    if (code === 'CONFLICT') return true
    const message =
        error instanceof Error
            ? error.message
            : 'message' in error && typeof error.message === 'string'
              ? error.message
              : ''
    return /plan changed since it was approved/i.test(message)
}

/**
 * Human renderings print names, field names, refs and hashes only. Plan
 * change `from`/`to` values and the resolved config are data (--json), never
 * human output, so a secret value cannot reach the terminal through them.
 */
function renderPlan(plan: DeclarativePlanView): string {
    const summary = plan.summary
    const lines = [
        `Plan ${plan.planHash}`,
        `Manifest ${plan.manifestHash} · planned ${plan.plannedAt}`,
        `${String(summary.create)} create, ${String(summary.update)} update, ${String(summary.unchanged)} unchanged, ${String(summary.remove)} remove, ${String(summary.manual)} manual, ${String(summary.errors)} errors`,
    ]
    if (plan.noop)
        lines.push('No changes: applying this plan would write nothing.')
    for (const change of plan.changes) {
        const fields = change.fields.map((field) => field.field)
        lines.push(
            `  ${change.action} ${change.entity} ${change.name}${fields.length > 0 ? ` (${fields.join(', ')})` : ''}`
        )
    }
    for (const secret of plan.secretReferences) {
        lines.push(
            `  secret ${secret.ref} present=${String(secret.present)} hash=${secret.hash ?? '(absent)'} usedBy=${secret.usedBy.join(', ')}`
        )
    }
    for (const issue of plan.issues) {
        lines.push(
            `  issue ${issue.path}: ${issue.message} [${issue.severity}]`
        )
    }
    for (const diagnostic of plan.diagnostics) {
        lines.push(`  ${formatDiagnostic(diagnostic)}`)
    }
    return lines.join('\n')
}

function renderApply(result: DeclarativeApplyView): string {
    const lines = [
        `Applied plan ${result.planHash}`,
        `Manifest ${result.manifestHash} · applied ${result.appliedAt}`,
    ]
    for (const applied of result.applied) {
        lines.push(`  ${applied.action} ${applied.entity} ${applied.name}`)
    }
    for (const skipped of result.skipped) {
        lines.push(`  skipped ${skipped.name}: ${skipped.reason}`)
    }
    for (const issue of result.issues) {
        lines.push(
            `  issue ${issue.path}: ${issue.message} [${issue.severity}]`
        )
    }
    for (const diagnostic of result.diagnostics) {
        lines.push(`  ${formatDiagnostic(diagnostic)}`)
    }
    return lines.join('\n')
}

function renderDrift(drift: DeclarativeDriftView): string {
    const lines = [
        drift.drifted
            ? 'Drifted from the applied document.'
            : 'No drift from the applied document.',
        `Managed: ${String(drift.managed)}${drift.appliedAt === null ? '' : ` · applied ${drift.appliedAt}`}${drift.manifestHash === null ? '' : ` · manifest ${drift.manifestHash}`}`,
    ]
    for (const change of drift.changes) {
        lines.push(
            `  ${change.action} ${change.entity} ${change.name}${change.fields.length > 0 ? ` (${change.fields.join(', ')})` : ''}`
        )
    }
    for (const secret of drift.secretDrift) {
        lines.push(
            `  secret ${secret.ref} changed=${String(secret.changed)} hash=${secret.hash ?? '(absent)'}`
        )
    }
    for (const diagnostic of drift.diagnostics) {
        lines.push(`  ${formatDiagnostic(diagnostic)}`)
    }
    return lines.join('\n')
}

function renderHistory(page: DeclarativeHistoryView): string {
    if (page.items.length === 0) return 'No declarative history.'
    const lines = [`History (${String(page.total)} total)`]
    for (const entry of page.items) {
        lines.push(`${historyLine(entry)} ${entry.status}`)
    }
    return lines.join('\n')
}

class DeclarativeCommandServiceImpl implements DeclarativeCommandServiceShape {
    plan(
        options: DeclarativePlanOptions
    ): ReturnType<DeclarativeCommandServiceShape['plan']> {
        return Effect.gen(function* () {
            const document = yield* readDeclarativeDocument(options.file)
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const projectId = yield* resolveProjectId(client, options.project)
            const planEffect: Effect.Effect<DeclarativePlanView, CommandError> =
                client.declarative.plan({
                    params: { projectId },
                    body: {
                        document,
                        ...(options.environment === undefined
                            ? {}
                            : { environment: options.environment }),
                    },
                })
            const plan = yield* planEffect
            return { data: plan, human: renderPlan(plan) }
        }).pipe(Effect.withSpan('cli.declarative.plan'))
    }

    apply(
        options: DeclarativeApplyOptions
    ): ReturnType<DeclarativeCommandServiceShape['apply']> {
        return Effect.gen(function* () {
            const document = yield* readDeclarativeDocument(options.file)
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const projectId = yield* resolveProjectId(client, options.project)

            let expectedPlanHash = options.planHash
            if (expectedPlanHash === undefined) {
                const planEffect: Effect.Effect<
                    DeclarativePlanView,
                    CommandError
                > = client.declarative.plan({
                    params: { projectId },
                    body: {
                        document,
                        ...(options.environment === undefined
                            ? {}
                            : { environment: options.environment }),
                    },
                })
                const plan = yield* planEffect
                const errors = plan.diagnostics.filter(
                    (diagnostic) => diagnostic.severity === 'error'
                )
                if (errors.length > 0) {
                    return yield* new CliError({
                        code: 'DECLARATIVE_INVALID',
                        exitCode: 2,
                        reason: 'the plan has errors and cannot be applied',
                        details: { diagnostics: plan.diagnostics },
                        hint: diagnosticsHint(plan.diagnostics),
                    })
                }
                expectedPlanHash = plan.planHash
                if (!options.yes) {
                    const accepted = yield* Effect.promise(() =>
                        options.confirm(plan)
                    )
                    if (!accepted) {
                        return yield* new CliError({
                            code: 'APPLY_CANCELLED',
                            exitCode: 1,
                            reason: 'apply cancelled',
                            hint: 'Run `deployer plan` to review, then apply with --yes or --plan-hash <hash>.',
                        })
                    }
                }
            }

            const applyEffect: Effect.Effect<
                DeclarativeApplyView,
                CommandError
            > = client.declarative
                .apply({
                    params: { projectId },
                    body: {
                        document,
                        expectedPlanHash,
                        ...(options.environment === undefined
                            ? {}
                            : { environment: options.environment }),
                    },
                })
                .pipe(
                    Effect.catch((error) =>
                        isStalePlanRefusal(error)
                            ? Effect.fail(
                                  new CliError({
                                      code: 'PLAN_STALE',
                                      exitCode: 1,
                                      reason: 'the plan changed since it was approved (stale plan hash)',
                                      details: { expectedPlanHash },
                                      hint: 'Re-run `deployer plan` and apply the new planHash.',
                                      cause: error,
                                  })
                              )
                            : Effect.fail(error)
                    )
                )
            const result = yield* applyEffect
            return { data: result, human: renderApply(result) }
        }).pipe(Effect.withSpan('cli.declarative.apply'))
    }

    drift(
        options: DeclarativeDriftOptions
    ): ReturnType<DeclarativeCommandServiceShape['drift']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const projectId = yield* resolveProjectId(client, options.project)
            const driftEffect: Effect.Effect<
                DeclarativeDriftView,
                CommandError
            > = client.declarative.drift({ params: { projectId } })
            const drift = yield* driftEffect
            return { data: drift, human: renderDrift(drift) }
        }).pipe(Effect.withSpan('cli.declarative.drift'))
    }

    history(
        options: DeclarativeHistoryOptions
    ): ReturnType<DeclarativeCommandServiceShape['history']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const projectId = yield* resolveProjectId(client, options.project)
            const historyEffect: Effect.Effect<
                DeclarativeHistoryView,
                CommandError
            > = client.declarative.history({
                params: { projectId },
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.operation === undefined
                        ? {}
                        : { operation: options.operation }),
                },
            })
            const page = yield* historyEffect
            return { data: page, human: renderHistory(page) }
        }).pipe(Effect.withSpan('cli.declarative.history'))
    }
}

export class DeclarativeCommandService extends Context.Service<
    DeclarativeCommandService,
    DeclarativeCommandServiceShape
>()('cli/commands/DeclarativeCommandService') {
    static readonly live = DeclarativeCommandServiceImpl
}
