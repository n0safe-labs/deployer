/**
 * Error types for the dependency-builder.
 *
 * Each carries the data needed to act on it, so a failure names the package or
 * path that caused it rather than just saying something went wrong.
 */

/**
 * Turbo could not answer with a build graph.
 *
 * The CLI is the graph: the detector no longer walks manifests to decide what an
 * application is, so a Turbo that cannot run (missing binary, a `turbo.json` it
 * refuses, a non-zero exit) is a hard failure rather than something to work around.
 */
export class TurboGraphError extends Error {
    constructor(
        readonly command: readonly string[],
        readonly exitCode: number,
        /** The CLI's own diagnostics, so the cause is not lost behind "it exited". */
        readonly stderr: string
    ) {
        super(
            `Turbo could not resolve the build graph (exit ${String(exitCode)}): turbo ${command.join(' ')}` +
                (stderr.trim() === '' ? '' : `\n${stderr.trim()}`)
        )
        this.name = 'TurboGraphError'
    }
}

export class WorkspaceScanError extends Error {
    constructor(
        message: string,
        readonly root: string
    ) {
        super(message)
        this.name = 'WorkspaceScanError'
    }
}

/**
 * No application could be resolved from the repository graph.
 *
 * The detector reads Turbo's build graph, so this means the repository itself
 * declares no application (a workspace under `apps/` that nothing imports) — the
 * union would be empty and every application would fail later with a
 * missing-package error far from the cause.
 */
export class NoEnabledApplicationsError extends Error {
    constructor(readonly detail: string) {
        super(
            `No enabled applications: ${detail}. ` +
                'An application is a workspace under apps/ that no other workspace depends on; Turbo reports the graph.'
        )
        this.name = 'NoEnabledApplicationsError'
    }
}

export class UnknownWorkspaceError extends Error {
    constructor(
        readonly workspaceName: string,
        readonly known: readonly string[]
    ) {
        super(
            `Workspace "${workspaceName}" is not part of the repository. ` +
                `Known workspaces: ${known.slice(0, 10).join(', ')}${known.length > 10 ? ', …' : ''}`
        )
        this.name = 'UnknownWorkspaceError'
    }
}

export class BuildFailedError extends Error {
    constructor(
        readonly command: readonly string[],
        readonly exitCode: number
    ) {
        super(
            `Command failed with exit code ${String(exitCode)}: ${command.join(' ')}`
        )
        this.name = 'BuildFailedError'
    }
}
