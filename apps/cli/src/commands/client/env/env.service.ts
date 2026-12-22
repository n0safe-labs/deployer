import { Context, Effect } from 'effect'

import type {
    ProjectVariable,
    ProjectVariablesView,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CommandUsageError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type EnvAssignment = {
    readonly key: string
    readonly value: string
    readonly isSecret: boolean
}

export type EnvSetView = {
    readonly created: readonly string[]
    readonly updated: readonly string[]
}

export type EnvUnsetView = {
    readonly removed: readonly string[]
    readonly missing: readonly string[]
}

export type EnvCommandServiceShape = {
    readonly list: (
        serviceId: string,
        environmentId: string
    ) => Effect.Effect<
        CommandResult<ProjectVariablesView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly set: (
        serviceId: string,
        environmentId: string,
        pairs: readonly string[],
        secretKeys: readonly string[]
    ) => Effect.Effect<
        CommandResult<EnvSetView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly unset: (
        serviceId: string,
        environmentId: string,
        keys: readonly string[]
    ) => Effect.Effect<
        CommandResult<EnvUnsetView>,
        CommandError,
        BffClient | CredentialStore
    >
}

class EnvCommandServiceImpl implements EnvCommandServiceShape {
    list(
        serviceId: string,
        environmentId: string
    ): ReturnType<EnvCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const view = yield* client.services.variables({
                params: { serviceId, environmentId },
            })
            return {
                data: view,
                human: renderVariables(view),
            }
        }).pipe(Effect.withSpan('cli.env.list'))
    }

    set(
        serviceId: string,
        environmentId: string,
        pairs: readonly string[],
        secretKeys: readonly string[]
    ): ReturnType<EnvCommandServiceShape['set']> {
        return Effect.gen(function* () {
            const parsed = parseAssignments(pairs, secretKeys)
            if (!parsed.ok) {
                return yield* new CommandUsageError(parsed.issues)
            }
            const assignments = parsed.assignments
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const view = yield* client.services.variables({
                params: { serviceId, environmentId },
            })
            const existing = new Map(
                view.variables.map((variable) => [variable.key, variable])
            )
            const created: string[] = []
            const updated: string[] = []

            for (const assignment of assignments) {
                const current = existing.get(assignment.key)
                if (current === undefined) {
                    yield* client.services.createVariable({
                        params: { serviceId, environmentId },
                        body: {
                            key: assignment.key,
                            value: assignment.value,
                            isSecret: assignment.isSecret,
                        },
                    })
                    created.push(assignment.key)
                    continue
                }
                yield* client.services.updateVariable({
                    params: {
                        serviceId,
                        environmentId,
                        variableId: current.id,
                    },
                    body: {
                        value: assignment.value,
                        // A secret stays secret unless a dedicated operation
                        // says otherwise; `env set` never declassifies one.
                        isSecret: assignment.isSecret || current.isSecret,
                    },
                })
                updated.push(assignment.key)
            }

            return {
                data: { created, updated },
                human: `${String(created.length)} variable(s) created, ${String(updated.length)} updated.`,
            }
        }).pipe(Effect.withSpan('cli.env.set'))
    }

    unset(
        serviceId: string,
        environmentId: string,
        keys: readonly string[]
    ): ReturnType<EnvCommandServiceShape['unset']> {
        return Effect.gen(function* () {
            if (keys.length === 0) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'at least one variable key is required',
                    },
                ])
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const view = yield* client.services.variables({
                params: { serviceId, environmentId },
            })
            const existing = new Map(
                view.variables.map((variable) => [variable.key, variable])
            )
            const removed: string[] = []
            const missing: string[] = []
            for (const key of new Set(keys)) {
                const variable = existing.get(key)
                if (variable === undefined) {
                    missing.push(key)
                    continue
                }
                yield* client.services.removeVariable({
                    params: {
                        serviceId,
                        environmentId,
                        variableId: variable.id,
                    },
                })
                removed.push(key)
            }
            return {
                data: { removed, missing },
                human:
                    missing.length === 0
                        ? `Removed ${String(removed.length)} variable(s).`
                        : `Removed ${String(removed.length)} variable(s); not found: ${missing.join(', ')}.`,
            }
        }).pipe(Effect.withSpan('cli.env.unset'))
    }
}

const VARIABLE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

type ParseIssues = readonly {
    readonly path: readonly PropertyKey[]
    readonly message: string
}[]

type AssignmentParseResult =
    | { readonly ok: true; readonly assignments: readonly EnvAssignment[] }
    | { readonly ok: false; readonly issues: ParseIssues }

function parseAssignments(
    pairs: readonly string[],
    secretKeys: readonly string[]
): AssignmentParseResult {
    if (pairs.length === 0) {
        return {
            ok: false,
            issues: [
                {
                    path: ['args'],
                    message: 'at least one KEY=VALUE assignment is required',
                },
            ],
        }
    }
    const secrets = new Set(secretKeys)
    const assignments = new Map<string, EnvAssignment>()
    for (const pair of pairs) {
        const index = pair.indexOf('=')
        if (index <= 0) {
            return {
                ok: false,
                issues: [
                    {
                        path: ['args'],
                        message: `expected KEY=VALUE, received "${pair}"`,
                    },
                ],
            }
        }
        const key = pair.slice(0, index)
        if (!VARIABLE_KEY.test(key)) {
            return {
                ok: false,
                issues: [
                    {
                        path: ['args'],
                        message: `invalid variable name "${key}"`,
                    },
                ],
            }
        }
        assignments.set(key, {
            key,
            value: pair.slice(index + 1),
            isSecret: secrets.has(key),
        })
    }
    const unknownSecret = secretKeys.find((key) => !assignments.has(key))
    if (unknownSecret !== undefined) {
        return {
            ok: false,
            issues: [
                {
                    path: ['options', 'secret'],
                    message: `--secret names "${unknownSecret}", which is not one of the assignments`,
                },
            ],
        }
    }
    return { ok: true, assignments: [...assignments.values()] }
}

function renderVariables(view: ProjectVariablesView): string {
    if (view.variables.length === 0) {
        return `No variables for ${view.environment.name}.`
    }
    const lines = view.variables.map((variable) => renderVariable(variable))
    lines.unshift(
        `${view.project.name} / ${view.environment.name} (${view.environment.id})`
    )
    return lines.join('\n')
}

function renderVariable(variable: ProjectVariable): string {
    const value = variable.isSecret
        ? variable.masked
        : (variable.value ?? '(empty)')
    const description =
        variable.description === null ? '' : `  # ${variable.description}`
    return `${variable.key}=${value}${description}`
}

export class EnvCommandService extends Context.Service<
    EnvCommandService,
    EnvCommandServiceShape
>()('cli/commands/EnvCommandService') {
    static readonly live = EnvCommandServiceImpl
}
