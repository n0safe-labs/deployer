import { Duration, Effect } from 'effect'

import type {
    RunbookActionKind,
    RunbookActionRow,
    RunbookRow,
} from '@deployer/schema/global/runtime/runbook'

import {
    normalizeActionConfig,
    planDryRun,
    type NormalizedActionConfig,
    type RunbookDryRunPlan,
    type RunbookDryRunTarget,
} from './runbook.rules'

/**
 * The runbook action handler registry.
 *
 * Every supported action kind registers one definition: config normalization,
 * dry-run planning and the live execution adapter. The executor is the single
 * dispatcher; adding a kind means adding a definition here (and widening the
 * persisted CHECK constraint), never adding a branch to the loop. An action
 * without a real adapter must fail/refuse — a handler never reports a success it
 * cannot prove.
 */
export type RunbookActionExecution = {
    readonly status: 'succeeded' | 'failed' | 'unsupported' | 'dry_run'
    readonly summary: string
    readonly details: Record<string, unknown>
    readonly error: string | null
    readonly timedOut: boolean
}

export type RunbookHandlerRuntime = {
    readonly restart: () => Effect.Effect<RunbookActionExecution, never, never>
    readonly redeploy: (
        config: Readonly<Record<string, unknown>>
    ) => Effect.Effect<RunbookActionExecution, never, never>
    readonly scale: (
        config: Readonly<Record<string, unknown>>
    ) => Effect.Effect<RunbookActionExecution, never, never>
    readonly rollback: (
        config: Readonly<Record<string, unknown>>
    ) => Effect.Effect<RunbookActionExecution, never, never>
    readonly runCommand: (
        config: Readonly<Record<string, unknown>>
    ) => Effect.Effect<RunbookActionExecution, never, never>
    readonly webhook: (
        config: Readonly<Record<string, unknown>>
    ) => Effect.Effect<RunbookActionExecution, never, never>
}

export type RunbookActionHandler = {
    readonly kind: RunbookActionKind
    readonly normalizeConfig: (
        raw: Readonly<Record<string, unknown>>
    ) => NormalizedActionConfig
    readonly planDryRun: (
        config: Readonly<Record<string, unknown>>,
        target: RunbookDryRunTarget
    ) => RunbookDryRunPlan
    readonly execute: (input: {
        readonly runbook: RunbookRow
        readonly action: RunbookActionRow
        readonly config: Readonly<Record<string, unknown>>
        readonly runtime: RunbookHandlerRuntime
    }) => Effect.Effect<RunbookActionExecution, never, never>
}

const failed = (
    summary: string,
    error: string,
    details: Record<string, unknown> = {}
): RunbookActionExecution => ({
    status: 'failed',
    summary,
    details,
    error,
    timedOut: false,
})

const legacyDefinition = (
    kind: Exclude<RunbookActionKind, 'approval' | 'wait'>,
    execute: (
        runtime: RunbookHandlerRuntime,
        config: Readonly<Record<string, unknown>>
    ) => Effect.Effect<RunbookActionExecution, never, never>
): RunbookActionHandler => ({
    kind,
    normalizeConfig: (raw) => normalizeActionConfig(kind, raw),
    planDryRun: (config, target) => planDryRun(kind, config, target),
    execute: ({ config, runtime }) => execute(runtime, config),
})

const waitHandler: RunbookActionHandler = {
    kind: 'wait',
    normalizeConfig: (raw) => normalizeActionConfig('wait', raw),
    planDryRun: (config, target) => planDryRun('wait', config, target),
    execute: ({ config }) => {
        const seconds =
            typeof config.seconds === 'number' &&
            Number.isInteger(config.seconds) &&
            config.seconds >= 1 &&
            config.seconds <= 3_600
                ? config.seconds
                : null
        if (seconds === null) {
            return Effect.succeed(
                failed(
                    'wait has no valid duration',
                    'wait.seconds must be an integer between 1 and 3600'
                )
            )
        }
        return Effect.sleep(Duration.seconds(seconds)).pipe(
            Effect.as({
                status: 'succeeded' as const,
                summary: `Waited ${String(seconds)} second(s)`,
                details: { seconds },
                error: null,
                timedOut: false,
            })
        )
    },
}

const approvalHandler: RunbookActionHandler = {
    kind: 'approval',
    normalizeConfig: (raw) => normalizeActionConfig('approval', raw),
    planDryRun: (config, target) => planDryRun('approval', config, target),
    // The executor intercepts approval actions and enforces the persisted gate
    // before any following action runs; calling execute directly must never
    // claim the gate was satisfied.
    execute: () =>
        Effect.succeed(
            failed(
                'Approval requires the executor approval gate',
                'approval action must be handled by the persisted approval gate; it was not approved'
            )
        ),
}

export const RUNBOOK_ACTION_HANDLER_LIST: readonly RunbookActionHandler[] = [
    legacyDefinition('restart', (runtime) => runtime.restart()),
    legacyDefinition('redeploy', (runtime, config) => runtime.redeploy(config)),
    legacyDefinition('scale', (runtime, config) => runtime.scale(config)),
    legacyDefinition('rollback', (runtime, config) => runtime.rollback(config)),
    legacyDefinition('run_command', (runtime, config) =>
        runtime.runCommand(config)
    ),
    legacyDefinition('webhook', (runtime, config) => runtime.webhook(config)),
    approvalHandler,
    waitHandler,
]

export const RUNBOOK_ACTION_HANDLERS: Readonly<
    Record<RunbookActionKind, RunbookActionHandler>
> = Object.fromEntries(
    RUNBOOK_ACTION_HANDLER_LIST.map((handler) => [handler.kind, handler])
) as Record<RunbookActionKind, RunbookActionHandler>

export function getRunbookActionHandler(
    kind: string
): RunbookActionHandler | null {
    return (
        (RUNBOOK_ACTION_HANDLERS as Record<string, RunbookActionHandler>)[
            kind
        ] ?? null
    )
}
