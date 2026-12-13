import { PROTOCOL_VERSION } from '@deployer/configurator-protocol'

import { nonEmptyString } from '@n0safe-labs/type-guards'

import packageManifest from '../../package.json'

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined

/**
 * The build-stamped version, with the package version as the dev fallback.
 * A published binary must be stamped; `0.1.0` is never written here.
 */
export const CLI_VERSION: string =
    nonEmpty(process.env.DEPLOYER_BUILD_VERSION) ?? packageManifest.version

export const CLI_PROTOCOL_VERSION: number = PROTOCOL_VERSION

export const CLI_BUILD_COMMIT: string | null =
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
