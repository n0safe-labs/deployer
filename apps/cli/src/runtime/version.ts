import { PROTOCOL_VERSION } from '@deployer/configurator-protocol'

import packageManifest from '../../package.json'

function nonEmpty(value: string | undefined): string | undefined {
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed
}

/**
 * The build-stamped version, with the package version as the dev fallback.
 * A published binary must be stamped; `0.1.0` is never written here.
 */
export const CLI_VERSION: string =
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    nonEmpty(process.env.DEPLOYER_BUILD_VERSION) ?? packageManifest.version

export const CLI_PROTOCOL_VERSION: number = PROTOCOL_VERSION

export const CLI_BUILD_COMMIT: string | null =
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    nonEmpty(process.env.DEPLOYER_BUILD_COMMIT) ?? null

export type VersionReport = {
    readonly cli: string
    readonly protocol: number
    readonly deployment?: string
    readonly ui?: string
    readonly buildCommit?: string
}

export function versionReport(deployment?: string, ui?: string): VersionReport {
    return {
        cli: CLI_VERSION,
        protocol: CLI_PROTOCOL_VERSION,
        ...(deployment === undefined ? {} : { deployment }),
        ...(ui === undefined ? {} : { ui }),
        ...(CLI_BUILD_COMMIT === null ? {} : { buildCommit: CLI_BUILD_COMMIT }),
    }
}
