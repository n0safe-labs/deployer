import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import {
    runSetupPreflight,
    setupPreflightProbeFrom,
    type SetupPreflightCheck,
} from '@deployer/shared/core/modules/setup/setup-preflight'

import { CredentialStore } from '../../client/credential-store'
import { OrchestratorClient } from '../../local/clients/orchestrator-client'
import { DeploymentMode } from '../../runtime/config/deployment-mode'

import type {
    DeployerEnvironment,
    ImageSource,
} from '../../runtime/config/config'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

export type DoctorCheck = {
    readonly id: string
    readonly label: string
    readonly outcome: 'ok' | 'failed' | 'skipped'
    readonly detail: string
    readonly fix?: string
    readonly required: boolean
}

export type DoctorReport = {
    readonly ready: boolean
    readonly exitCode: 0 | 4 | 5
    readonly checks: readonly DoctorCheck[]
    readonly mode: DeployerEnvironment
    readonly imageSource: ImageSource
    readonly checkedAt: string
}

export type DoctorCommandServiceShape = {
    readonly run: () => Effect.Effect<
        CommandResult<DoctorReport>,
        never,
        DockerEngine | OrchestratorClient | CredentialStore | DeploymentMode
    >
}

class DoctorCommandServiceImpl implements DoctorCommandServiceShape {
    run(): ReturnType<DoctorCommandServiceShape['run']> {
        return Effect.gen(function* () {
            const docker = yield* DockerEngine
            const orchestrator = yield* OrchestratorClient
            const credentials = yield* CredentialStore
            const mode = yield* DeploymentMode

            const dockerInfo = yield* docker
                .info()
                .pipe(Effect.catchCause(() => Effect.succeed(null)))
            const containers =
                dockerInfo === null
                    ? null
                    : yield* docker.containers
                          .list({ all: true })
                          .pipe(Effect.catchCause(() => Effect.succeed(null)))
            const orchestratorStatus = yield* orchestrator.status()
            const credentialInspection = yield* credentials.inspect()

            const preflight = runSetupPreflight(
                setupPreflightProbeFrom({
                    dockerVersion: dockerInfo?.ServerVersion ?? null,
                    dockerObservable: true,
                    containers,
                    alreadyInstalled: null,
                    dataPath: mode.dataPath,
                    now: new Date(),
                    selfContainerId: process.env.HOSTNAME,
                })
            )

            const checks: DoctorCheck[] = preflight.checks.map(
                (check: SetupPreflightCheck) => ({
                    id: check.id,
                    label: check.label,
                    outcome: check.outcome,
                    detail: check.detail,
                    ...(check.fix === undefined ? {} : { fix: check.fix }),
                    required: check.required,
                })
            )

            checks.push({
                id: 'orchestrator',
                label: 'Orchestrator engine',
                outcome:
                    orchestratorStatus === null
                        ? 'failed'
                        : orchestratorStatus.phase === 'failed'
                          ? 'failed'
                          : 'ok',
                detail:
                    orchestratorStatus === null
                        ? 'the orchestrator did not answer'
                        : `${orchestratorStatus.mode} · ${orchestratorStatus.phase}`,
                ...(orchestratorStatus === null
                    ? { fix: 'Run `deployer start` for this node.' }
                    : {}),
                required: true,
            })

            checks.push({
                id: 'credentials',
                label: 'CLI credentials',
                outcome:
                    !credentialInspection.exists ||
                    credentialInspection.profiles === 0
                        ? 'skipped'
                        : credentialInspection.secure
                          ? 'ok'
                          : 'failed',
                detail: !credentialInspection.exists
                    ? 'no credential file (client commands need `deployer login`)'
                    : credentialInspection.profiles === 0
                      ? 'no stored profile'
                      : credentialInspection.secure
                        ? `${String(credentialInspection.profiles)} profile(s), private file`
                        : `${String(credentialInspection.profiles)} profile(s), file is group/world readable`,
                ...(credentialInspection.exists && !credentialInspection.secure
                    ? { fix: `chmod 600 ${credentialInspection.path}` }
                    : {}),
                required: false,
            })

            const preflightFailed = preflight.checks.some(
                (check) =>
                    check.required &&
                    check.id !== 'already-installed' &&
                    check.outcome === 'failed'
            )
            const dockerUnavailable = dockerInfo === null
            const orchestratorUnavailable = orchestratorStatus === null
            const orchestratorFailed =
                orchestratorStatus !== null &&
                orchestratorStatus.phase === 'failed'
            const credentialInsecure =
                credentialInspection.exists && !credentialInspection.secure

            const exitCode: 0 | 4 | 5 = dockerUnavailable
                ? 5
                : preflightFailed
                  ? 4
                  : orchestratorUnavailable
                    ? 5
                    : orchestratorFailed || credentialInsecure
                      ? 4
                      : 0

            const report: DoctorReport = {
                ready: exitCode === 0,
                exitCode,
                checks,
                mode: mode.environment,
                imageSource: mode.imageSource,
                checkedAt: preflight.checkedAt.toISOString(),
            }

            return {
                data: report,
                human: renderDoctor(report),
                exitCode,
            }
        }).pipe(Effect.withSpan('cli.doctor'))
    }
}

function renderDoctor(report: DoctorReport): string {
    const lines = [
        `Doctor: ${report.ready ? 'ready' : 'not ready'} · ${report.mode} · images ${report.imageSource}`,
    ]
    for (const check of report.checks) {
        const mark =
            check.outcome === 'ok'
                ? '✓'
                : check.outcome === 'failed'
                  ? '✗'
                  : '-'
        lines.push(`${mark} ${check.label}: ${check.detail}`)
        if (check.fix !== undefined) lines.push(`  fix: ${check.fix}`)
    }
    return lines.join('\n')
}

export class DoctorCommandService extends Context.Service<
    DoctorCommandService,
    DoctorCommandServiceShape
>()('cli/commands/DoctorCommandService') {
    static readonly live = DoctorCommandServiceImpl
}
