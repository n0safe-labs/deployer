#!/usr/bin/env bun
import 'reflect-metadata'

import {
    assertRequirementsMet,
    configureBoundary,
    createModuleContext,
    EffectHostModule,
    EffectRuntimeModule,
} from './runtime/nest-effect.mjs'
import { CommandFactory } from './runtime/effect-command'
import {
    CiDoctorCommand,
    ContractsCheckCommand,
    ContractsDoctorCommand,
    DocsCheckCommand,
    DocsDoctorCommand,
    InfraCheckCommand,
    InfraDoctorCommand,
    NestCheckCommand,
    NestDoctorCommand,
    NestExplainCommand,
    NestGraphCommand,
    NestLogsCommand,
    NestReferencesCommand,
    NestScanCommand,
    QualityCheckCommand,
    QualityDoctorCommand,
    TestsDoctorCommand,
    WebCheckCommand,
    WebDoctorCommand,
} from './modules/doctor.commands'
import { EffectCommandModule } from './runtime/effect-command'

async function bootstrap(): Promise<void> {
    try {
        configureBoundary({ service: 'doctor', passThroughFailures: true })
        const DoctorModule = assertRequirementsMet(
            class extends createModuleContext({
                imports: [
                    EffectRuntimeModule,
                    EffectHostModule,
                    EffectCommandModule,
                ],
                providers: [
                    NestDoctorCommand,
                    NestScanCommand,
                    NestGraphCommand,
                    NestReferencesCommand,
                    NestExplainCommand,
                    NestLogsCommand,
                    NestCheckCommand,
                    WebDoctorCommand,
                    WebCheckCommand,
                    DocsDoctorCommand,
                    DocsCheckCommand,
                    ContractsDoctorCommand,
                    ContractsCheckCommand,
                    QualityDoctorCommand,
                    QualityCheckCommand,
                    InfraDoctorCommand,
                    InfraCheckCommand,
                    TestsDoctorCommand,
                    CiDoctorCommand,
                ],
            }) {}
        )

        await CommandFactory.run(DoctorModule, {
            abortOnError: false,
            logger: false,
            cliName: 'doctor',
            errorHandler: (error: unknown) => {
                const code =
                    typeof error === 'object' &&
                    error !== null &&
                    'code' in error &&
                    typeof error.code === 'string'
                        ? error.code
                        : undefined
                if (code === 'commander.helpDisplayed') {
                    process.exitCode = 0
                    return
                }
                process.exitCode = 2
                process.stderr.write(
                    `doctor: ${error instanceof Error ? error.message : String(error)}\n`
                )
            },
        })
    } catch (error: unknown) {
        process.exitCode = 1
        process.stderr.write(
            `doctor: ${error instanceof Error ? error.message : String(error)}\n`
        )
    }

    process.exit(process.exitCode ?? 0)
}

void bootstrap()
