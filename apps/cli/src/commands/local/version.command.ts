import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'

import { Command } from '../../runtime/command/effect-command'
import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { versionReport } from '../../runtime/version'
import { CliCommand } from '../cli-command'

import type { CommandError } from '../../runtime/command/effect-command'
import type {
    DeployerEnvironment,
    ImageSource,
} from '../../runtime/config/config'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

export type VersionView = {
    readonly cli: string
    readonly protocol: number
    readonly deployment?: string
    readonly ui?: string
    readonly buildCommit?: string
    readonly environment: DeployerEnvironment
    readonly imageSource: ImageSource
    readonly endpoints: {
        readonly bffUrl: string
        readonly orchestratorUrl: string
        readonly setupUiUrl: string
    }
}

@Command({
    name: 'version',
    description: 'Show CLI, protocol, environment and artifact versions',
})
@Injectable()
export class VersionCommand extends CliCommand<DeploymentMode> {
    execute(): Effect.Effect<
        CommandResult<VersionView>,
        CommandError,
        DeploymentMode
    > {
        return Effect.gen(function* () {
            const mode = yield* DeploymentMode
            const report = mode.report()
            const versions = versionReport(report.releaseVersion)
            const view: VersionView = {
                ...versions,
                environment: report.environment,
                imageSource: report.imageSource,
                endpoints: {
                    bffUrl: report.endpoints.bffUrl,
                    orchestratorUrl: report.endpoints.orchestratorUrl,
                    setupUiUrl: report.endpoints.setupUiUrl,
                },
            }

            const lines = [
                `Deployer ${versions.cli} (protocol ${String(versions.protocol)})`,
                `Environment ${report.environment} · images ${report.imageSource}`,
                `BFF ${report.endpoints.bffUrl}`,
            ]
            if (versions.deployment !== undefined) {
                lines.push(`Deployment ${versions.deployment}`)
            }
            if (versions.buildCommit !== undefined) {
                lines.push(`Build ${versions.buildCommit}`)
            }
            if (
                report.environment === 'production' &&
                report.imageSource === 'local-build'
            ) {
                lines.push(
                    'warning: production with local-build images is a development override'
                )
            }

            return {
                data: view,
                human: lines.join('\n'),
            }
        }).pipe(Effect.withSpan('cli.version'))
    }
}
