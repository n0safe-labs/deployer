/**
 * The wire protocol of the one-shot install job (`bun run provision`).
 *
 * Stdout carries JSON Lines and NOTHING else: one object per line, which the orchestrator parses line by line.
 * Human diagnostics go to stderr. The shapes below are the contract; the orchestrator mirrors them.
 */

export const INSTALL_STEP_IDS = [
    'ensure_empty',
    'run_migrations',
    'seed_initial_data',
] as const

export type InstallStepId = (typeof INSTALL_STEP_IDS)[number]

export type InstallStepStatus =
    'in_progress' | 'completed' | 'skipped' | 'failed'

export type InstallEvent =
    | {
          readonly type: 'step'
          readonly id: InstallStepId
          readonly status: InstallStepStatus
          readonly detail?: string
      }
    | {
          readonly type: 'log'
          readonly stepId: InstallStepId
          readonly line: string
      }
    | { readonly type: 'done' }
    | {
          readonly type: 'failed'
          readonly stepId: InstallStepId
          readonly reason: string
      }

/** One event as one line: valid JSON, no embedded newline (JSON escapes them), terminated by `\n`. */
export function serializeEvent(event: InstallEvent): string {
    return `${JSON.stringify(event)}\n`
}

/** Write one event to stdout. */
export function emit(event: InstallEvent): void {
    process.stdout.write(serializeEvent(event))
}
