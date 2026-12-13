/**
 * Configuration of the one-shot install job (setup v2, phase B).
 *
 * ── WHY THIS READS A PLAIN RECORD AND NOT `EnvService` ──────────────────────
 * `EnvService` is typed by the platform's env schema (`@deployer/env`), which this
 * module does not own. The job's variables are read ONCE from the process
 * environment through a pure parser, so a missing schema entry cannot break boot
 * and the parser can be specified without touching `process.env`.
 *
 * ── WHAT IS NEVER IN AN ERROR ───────────────────────────────────────────────
 * Errors name the VARIABLES that are missing, never their values: an image
 * reference or a network name is harmless, but the habit is what keeps a future
 * variable (a registry credential) from leaking through the same message.
 */

/** A string-keyed view of an environment, so a spec can pass its own. */
export type EnvSource = Readonly<Record<string, string | undefined>>

/** The flag that moves the install from the API to the orchestrator. */
export const INSTALL_FLAG_ENV = 'ORCHESTRATOR_RUNS_INSTALL'

/** Where the dependency outputs are mounted inside the job container. */
export const DEP_OUTPUT_MOUNT = '/app/dep-output'

export interface InstallJobConfig {
    /** The identity image the job runs (`DEPLOYER_INSTALL_IMAGE`). */
    readonly image: string
    /** A docker network to attach the job to, so it can reach the database host. */
    readonly network: string | null
    /** A named volume holding the dependency outputs, mounted read-only. */
    readonly depOutputVolume: string | null
    /** Passed through so the job logs and behaves like the rest of the platform. */
    readonly nodeEnv: string | null
}

/** A required variable is missing; `missing` holds NAMES only. */
export class InstallJobConfigError extends Error {
    override readonly name = 'InstallJobConfigError'

    constructor(readonly missing: readonly string[]) {
        super(
            `The install job is enabled (${INSTALL_FLAG_ENV}) but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set`
        )
    }
}

/** A trimmed value, or `null` when the variable is unset or blank. */
function present(value: string | undefined): string | null {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed === '' ? null : trimmed
}

/**
 * Whether the orchestrator runs the install itself. Truthy is `1` or `true`
 * (case-insensitive); everything else, including unset, is OFF — the forward to
 * the API stays exactly as it was.
 */
export function installRunsInOrchestrator(
    source: EnvSource = process.env
): boolean {
    const value = present(source[INSTALL_FLAG_ENV])?.toLowerCase()
    return value === '1' || value === 'true'
}

/**
 * Read the job's configuration. Throws `InstallJobConfigError` naming every
 * missing required variable (today only `DEPLOYER_INSTALL_IMAGE`).
 */
export function parseInstallJobConfig(
    source: EnvSource = process.env
): InstallJobConfig {
    const image = present(source.DEPLOYER_INSTALL_IMAGE)
    if (image === null)
        throw new InstallJobConfigError(['DEPLOYER_INSTALL_IMAGE'])

    return {
        image,
        network: present(source.INSTALL_JOB_NETWORK),
        depOutputVolume: present(source.INSTALL_JOB_DEP_OUTPUT_VOLUME),
        nodeEnv: present(source.NODE_ENV),
    }
}
