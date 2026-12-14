import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import type {
    ConfigApply,
    ConfigDiff,
    ConfigValue,
    EffectiveConfig,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type ConfigExportView =
    EffectiveConfig | { readonly out: string; readonly bytes: number }

export type ConfigCommandServiceShape = {
    readonly get: (
        key: string
    ) => Effect.Effect<
        CommandResult<ConfigValue>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly set: (
        key: string,
        value: unknown
    ) => Effect.Effect<
        CommandResult<ConfigApply>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly export: (
        out?: string
    ) => Effect.Effect<
        CommandResult<ConfigExportView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly diff: () => Effect.Effect<
        CommandResult<ConfigDiff>,
        CommandError,
        BffClient | CredentialStore
    >
}

class ConfigCommandServiceImpl implements ConfigCommandServiceShape {
    get(key: string): ReturnType<ConfigCommandServiceShape['get']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const value = yield* client.config.get({ query: { key } })
            return {
                data: value,
                human: renderConfigValue(value),
            }
        }).pipe(Effect.withSpan('cli.config.get'))
    }

    set(
        key: string,
        value: unknown
    ): ReturnType<ConfigCommandServiceShape['set']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const applied = yield* client.config.set({ key, value })
            const session =
                applied.session === null
                    ? undefined
                    : ` Open the configurator: ${applied.session.url ?? applied.session.id}`
            const succeeded = applied.applied || applied.code === 'unchanged'
            return {
                data: applied,
                human: `${applied.key}  ${applied.code}${applied.reason === null ? '' : `  ${applied.reason}`}${session ?? ''}`,
                ...(succeeded ? {} : { exitCode: 1 as const }),
            }
        }).pipe(Effect.withSpan('cli.config.set'))
    }

    export(out?: string): ReturnType<ConfigCommandServiceShape['export']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const effective = yield* client.config.export({})
            if (out === undefined) {
                return {
                    data: effective,
                    human: JSON.stringify(effective, null, 2),
                }
            }
            const bytes = yield* writeConfigFile(out, effective)
            return {
                data: { out, bytes },
                human: `Wrote ${String(bytes)} bytes to ${out}.`,
            }
        }).pipe(Effect.withSpan('cli.config.export'))
    }

    diff(): ReturnType<ConfigCommandServiceShape['diff']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const diff = yield* client.config.diff({})
            return {
                data: diff,
                human: renderConfigDiff(diff),
            }
        }).pipe(Effect.withSpan('cli.config.diff'))
    }
}

/** JSON literals are values; anything else is the string the operator typed. */
export function parseConfigValue(raw: string): unknown {
    try {
        return JSON.parse(raw) as unknown
    } catch {
        return raw
    }
}

function renderConfigValue(value: ConfigValue): string {
    const rendered = value.found ? JSON.stringify(value.value) : '(not found)'
    const redacted = value.redacted ? '  (redacted)' : ''
    const source = value.source === null ? '' : `  [${value.source}]`
    return `${value.key} = ${rendered}${redacted}${source}`
}

function renderConfigDiff(diff: ConfigDiff): string {
    const changed = diff.entries.filter((entry) => entry.changed)
    if (changed.length === 0) return 'Configuration matches the defaults.'
    const lines = changed.map(
        (entry) =>
            `${entry.key}: ${JSON.stringify(entry.current)} (default ${JSON.stringify(entry.expected)})`
    )
    if (diff.notChecked.length > 0) {
        lines.push(`Not checked: ${diff.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

function writeConfigFile(
    path: string,
    config: EffectiveConfig
): Effect.Effect<number, CommandError> {
    return Effect.tryPromise({
        try: async () => {
            await mkdir(dirname(path), { recursive: true, mode: 0o700 })
            const body = `${JSON.stringify(config, null, 2)}\n`
            await writeFile(path, body, { encoding: 'utf8', mode: 0o600 })
            return Buffer.byteLength(body)
        },
        catch: (cause) =>
            new CliError({
                code: 'CONFIG_EXPORT_FAILED',
                exitCode: 1,
                reason: `Could not write ${path}.`,
                ...(cause instanceof Error ? { details: cause.message } : {}),
                cause,
            }),
    })
}

export class ConfigCommandService extends Context.Service<
    ConfigCommandService,
    ConfigCommandServiceShape
>()('cli/commands/ConfigCommandService') {
    static readonly live = ConfigCommandServiceImpl
}
