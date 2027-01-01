#!/usr/bin/env bun
import 'reflect-metadata'

import {
    ArchitectureCheckCommand,
    ArchitectureDoctorCommand,
    CiDoctorCommand,
    ContractsCheckCommand,
    ContractsDoctorCommand,
    DocsCheckCommand,
    DocsDoctorCommand,
    InfraCheckCommand,
    InfraDoctorCommand,
    IntegrationCheckCommand,
    IntegrationDoctorCommand,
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
import { CommandFactory, EffectCommandModule } from './runtime/effect-command'
import {
    assertRequirementsMet,
    configureBoundary,
    createModuleContext,
    EffectHostModule,
    EffectRuntimeModule,
} from './runtime/nest-effect.mjs'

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
                    ArchitectureDoctorCommand,
                    ArchitectureCheckCommand,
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
                    IntegrationDoctorCommand,
                    IntegrationCheckCommand,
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
