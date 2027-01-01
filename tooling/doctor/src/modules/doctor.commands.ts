import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'

import {
    CHECK_GROUPS,
    CI_CHECKS,
    parseConcurrency,
    runCheckGroup,
    runCheckTasks,
    integrationTasks,
    type CheckGroup,
} from '../checks/checks'
import {
    analyzeRepository,
    parseNestRuntimeLog,
    renderTerminal,
    runtimeFindings,
    toMermaid,
    toSarif,
    type Finding,
} from '../nest/doctor'
import {
    Command,
    EffectCommandRunner,
    Option,
    SubCommand,
} from '../runtime/effect-command'
import { repositoryRoot } from '../runtime/repository-root'

type OutputFormat = 'terminal' | 'json' | 'sarif' | 'mermaid'
type FailOn = 'never' | 'error' | 'warning'

function print(value: unknown): void {
    process.stdout.write(
        typeof value === 'string'
            ? value + '\n'
            : JSON.stringify(value, null, 2) + '\n'
    )
}

function formatFindings(findings: Finding[], format: OutputFormat): unknown {
    if (format === 'json') return findings
    if (format === 'sarif') return toSarif(findings)
    return findings
        .map((item) =>
            [
                '[' +
                    item.severity.toUpperCase() +
                    '] ' +
                    item.id +
                    ' ' +
                    item.title,
                '  ' + item.message,
                ...(item.evidence ?? []).map(
                    (evidence) => '  evidence: ' + evidence
                ),
                ...item.suggestions.map((suggestion) => '  fix: ' + suggestion),
            ].join('\n')
        )
        .join('\n\n')
}

function parentCommand(message: string): Effect.Effect<number> {
    return Effect.sync(() => {
        process.stderr.write(message + '\n')
        return 2
    })
}

function groupCommand(
    group: CheckGroup,
    options: Record<string, unknown>
): Effect.Effect<number> {
    return Effect.promise(() =>
        runCheckGroup(
            repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            ),
            group,
            parseConcurrency(
                typeof options.concurrency === 'string'
                    ? options.concurrency
                    : typeof options.concurrency === 'number'
                      ? String(options.concurrency)
                      : undefined
            )
        )
    )
}

function rootOption(value: string): string {
    return value
}
function concurrencyOption(value: string): string {
    return value
}

@SubCommand({
    name: 'scan',
    description: 'Scan Nest modules, providers, controllers and Effect Layers',
})
@Injectable()
export class NestScanCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.sync(() => {
            const root = repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            )
            const result = analyzeRepository(
                root,
                typeof options.project === 'string'
                    ? options.project
                    : undefined
            )
            const format = (options.format ?? 'terminal') as OutputFormat
            if (format === 'json') print(result)
            else if (format === 'sarif') print(toSarif(result.findings))
            else if (format === 'mermaid') print(toMermaid(result.modules))
            else print(renderTerminal(result))

            const errors = result.findings.filter(
                (finding) => finding.severity === 'error'
            ).length
            const warnings = result.findings.filter(
                (finding) => finding.severity === 'warning'
            ).length
            const failOn = (options.failOn ?? 'never') as FailOn
            return (failOn === 'error' && errors > 0) ||
                (failOn === 'warning' && errors + warnings > 0)
                ? 1
                : 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--project <name>',
        description: 'Limit scan to a project/service',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--format <format>',
        description: 'terminal | json | sarif | mermaid',
    })
    parseFormat(value: string): string {
        return value
    }

    @Option({
        flags: '--fail-on <severity>',
        description: 'never | error | warning (default: never)',
    })
    parseFailOn(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'graph',
    description: 'Print the static Nest dependency graph',
})
@Injectable()
export class NestGraphCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.sync(() => {
            const root = repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            )
            const result = analyzeRepository(
                root,
                typeof options.project === 'string'
                    ? options.project
                    : undefined
            )
            const format = (options.format ?? 'mermaid') as OutputFormat
            print(
                format === 'json'
                    ? result.modules
                    : format === 'sarif'
                      ? toSarif(result.findings)
                      : toMermaid(result.modules)
            )
            return 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--project <name>',
        description: 'Limit graph to a project/service',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--format <format>',
        description: 'mermaid | json | sarif',
    })
    parseFormat(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'references',
    description: 'Find providers and diagnostics for a token',
})
@Injectable()
export class NestReferencesCommand extends EffectCommandRunner {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.sync(() => {
            const token = args[0] ?? ''
            if (token.length === 0) {
                process.stderr.write('Usage: doctor nest references <token>\n')
                return 2
            }
            const result = analyzeRepository(
                repositoryRoot(
                    typeof options.root === 'string' ? options.root : undefined
                )
            )
            const owners = result.modules.filter((module) =>
                module.providers.some((provider) =>
                    provider.tokens.includes(token)
                )
            )
            const findings = result.findings.filter(
                (finding) =>
                    (finding.evidence ?? []).some((evidence) =>
                        evidence.includes(token)
                    ) || finding.message.includes(token)
            )
            print({
                token,
                providers: owners.map((module) => ({
                    module: module.name,
                    file: module.file,
                    project: module.project,
                })),
                diagnostics: findings,
                importedBy: result.modules
                    .filter((module) => module.imports.includes(token))
                    .map((module) => ({
                        module: module.name,
                        file: module.file,
                    })),
            })
            return 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }
}

@SubCommand({ name: 'explain', description: 'Explain a rule or finding ID' })
@Injectable()
export class NestExplainCommand extends EffectCommandRunner {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.sync(() => {
            const rule = args[0] ?? ''
            if (rule.length === 0) {
                process.stderr.write(
                    'Usage: doctor nest explain <rule-id-or-name>\n'
                )
                return 2
            }
            const result = analyzeRepository(
                repositoryRoot(
                    typeof options.root === 'string' ? options.root : undefined
                )
            )
            const matches = result.findings.filter(
                (finding) => finding.id === rule || finding.rule === rule
            )
            print(
                matches.length > 0
                    ? matches
                    : {
                          query: rule,
                          message: 'No matching finding in the current scan.',
                          knownRules: [
                              ...new Set(
                                  result.findings.map((item) => item.rule)
                              ),
                          ].sort(),
                      }
            )
            return 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }
}

@SubCommand({
    name: 'logs',
    description: 'Parse NEST_DEBUG=1 InjectorLogger output',
})
@Injectable()
export class NestLogsCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.sync(() => {
            const root = repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            )
            const file =
                typeof options.file === 'string' ? options.file : undefined
            const content =
                file !== undefined && file !== '-'
                    ? readFileSync(resolve(root, file), 'utf8')
                    : readFileSync(0, 'utf8')
            const findings = runtimeFindings(parseNestRuntimeLog(content))
            print(
                findings.length > 0
                    ? formatFindings(
                          findings,
                          (options.format ?? 'terminal') as OutputFormat
                      )
                    : 'No unresolved Nest dependency errors found in the supplied log.'
            )
            return findings.length > 0 ? 1 : 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--file <path>',
        description: 'Read a log file, or - for stdin',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--format <format>',
        description: 'terminal | json | sarif',
    })
    parseFormat(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'check',
    description: 'Run all focused Nest architecture guards',
})
@Injectable()
export class NestCheckCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.promise(async () => {
            const root = repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            )
            const concurrency = parseConcurrency(
                typeof options.concurrency === 'string'
                    ? options.concurrency
                    : undefined
            )
            const code = await runCheckGroup(root, 'nest', concurrency)
            process.stdout.write(
                '\nInformational static Nest Doctor report (not a blocking gate):\n'
            )
            try {
                process.stdout.write(
                    renderTerminal(analyzeRepository(root)) + '\n'
                )
            } catch (error: unknown) {
                process.stderr.write(
                    'Nest Doctor static scan could not complete: ' +
                        (error instanceof Error
                            ? error.message
                            : String(error)) +
                        '\n'
                )
            }
            return code
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--concurrency <count>',
        description: 'Parallel checks (1-4, default 2)',
    })
    parseConcurrency(value: string): string {
        return concurrencyOption(value)
    }
}

@Command({
    name: 'nest',
    description: 'NestJS and Effect module diagnostics',
    subCommands: [
        NestScanCommand,
        NestGraphCommand,
        NestReferencesCommand,
        NestExplainCommand,
        NestLogsCommand,
        NestCheckCommand,
    ],
})
@Injectable()
export class NestDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand(
            'Choose: scan, graph, references, explain, logs or check'
        )
    }
}

class GroupCommand extends EffectCommandRunner {
    constructor(private readonly group: CheckGroup) {
        super()
    }

    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return groupCommand(this.group, options)
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--concurrency <count>',
        description: 'Parallel checks (1-4, default 2)',
    })
    parseConcurrency(value: string): string {
        return concurrencyOption(value)
    }
}

@SubCommand({ name: 'check', description: 'Run web UI quality guards' })
@Injectable()
export class WebCheckCommand extends GroupCommand {
    constructor() {
        super('web')
    }
}

@Command({
    name: 'web',
    description: 'Dashboard polling, design-token and accessibility checks',
    subCommands: [WebCheckCommand],
})
@Injectable()
export class WebDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@SubCommand({
    name: 'check',
    description: 'Run documentation integrity guards',
})
@Injectable()
export class DocsCheckCommand extends GroupCommand {
    constructor() {
        super('docs')
    }
}

@Command({
    name: 'docs',
    description: 'Documentation catalogue and consistency checks',
    subCommands: [DocsCheckCommand],
})
@Injectable()
export class DocsDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@SubCommand({
    name: 'check',
    description: 'Run contract and repository-boundary guards',
})
@Injectable()
export class ContractsCheckCommand extends GroupCommand {
    constructor() {
        super('contracts')
    }
}

@Command({
    name: 'contracts',
    description: 'Contract, API access and repository-scope checks',
    subCommands: [ContractsCheckCommand],
})
@Injectable()
export class ContractsDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@SubCommand({
    name: 'check',
    description: 'Run environment and code-quality ratchets',
})
@Injectable()
export class QualityCheckCommand extends GroupCommand {
    constructor() {
        super('quality')
    }
}

@Command({
    name: 'quality',
    description: 'Environment, quality-baseline and AbortSignal checks',
    subCommands: [QualityCheckCommand],
})
@Injectable()
export class QualityDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@SubCommand({
    name: 'check',
    description: 'Run Swarm CLI and infrastructure guard checks',
})
@Injectable()
export class InfraCheckCommand extends GroupCommand {
    constructor() {
        super('infra')
    }
}

@Command({
    name: 'infra',
    description: 'Infrastructure and Swarm CLI checks',
    subCommands: [InfraCheckCommand],
})
@Injectable()
export class InfraDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@SubCommand({
    name: 'check',
    description: 'Run the type-aware repository architecture lint',
})
@Injectable()
export class ArchitectureCheckCommand extends GroupCommand {
    constructor() {
        super('architecture')
    }
}

@Command({
    name: 'architecture',
    description: 'Repository-wide architecture lint and module boundary checks',
    subCommands: [ArchitectureCheckCommand],
})
@Injectable()
export class ArchitectureDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@Command({
    name: 'tests',
    description: 'Run formatting, test ratchet and focused guard suites',
})
@Injectable()
export class TestsDoctorCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.promise(() =>
            runCheckTasks(
                repositoryRoot(
                    typeof options.root === 'string' ? options.root : undefined
                ),
                CHECK_GROUPS.tests,
                typeof options.concurrency === 'string'
                    ? parseConcurrency(options.concurrency)
                    : 1
            ).then((results) =>
                results.some((result) => result.exitCode !== 0) ? 1 : 0
            )
        )
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--concurrency <count>',
        description: 'Parallel checks (1-4, default 1 for tests)',
    })
    parseConcurrency(value: string): string {
        return concurrencyOption(value)
    }
}

@SubCommand({
    name: 'check',
    description:
        'Run post-build protocol, migration and documentation gates in order',
})
@Injectable()
export class IntegrationCheckCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.promise(async () => {
            const root = repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            )
            const docsBase =
                typeof options.base === 'string'
                    ? options.base
                    : 'origin/rewrite-v3'
            const tasks = integrationTasks(docsBase)
            const results = await runCheckTasks(root, tasks, 1, undefined, true)
            return results.some((result) => result.exitCode !== 0) ? 1 : 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--base <ref>',
        description:
            'Git ref/SHA for the docs same-change check; migration retains origin/rewrite-v3',
    })
    parseBase(value: string): string {
        return value
    }
}

@Command({
    name: 'integration',
    description:
        'Post-build runtime protocol, migration and docs integration gates',
    subCommands: [IntegrationCheckCommand],
})
@Injectable()
export class IntegrationDoctorCommand extends EffectCommandRunner {
    execute(): Effect.Effect<number> {
        return parentCommand('Choose: check')
    }
}

@Command({
    name: 'ci',
    description:
        'Run the repository CI guard suite (tests and integration gates have dedicated jobs)',
})
@Injectable()
export class CiDoctorCommand extends EffectCommandRunner {
    execute(
        _args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<number> {
        return Effect.promise(async () => {
            const root = repositoryRoot(
                typeof options.root === 'string' ? options.root : undefined
            )
            const concurrency = parseConcurrency(
                typeof options.concurrency === 'string'
                    ? options.concurrency
                    : undefined
            )
            const results = await runCheckTasks(root, CI_CHECKS, concurrency)

            process.stdout.write(
                '\nInformational static Nest Doctor report (not a blocking gate):\n'
            )
            try {
                process.stdout.write(
                    renderTerminal(analyzeRepository(root)) + '\n'
                )
            } catch (error: unknown) {
                process.stderr.write(
                    'Nest Doctor static scan could not complete: ' +
                        (error instanceof Error
                            ? error.message
                            : String(error)) +
                        '\n'
                )
            }

            return results.some((result) => result.exitCode !== 0) ? 1 : 0
        })
    }

    @Option({ flags: '--root <path>', description: 'Repository root' })
    parseRoot(value: string): string {
        return rootOption(value)
    }

    @Option({
        flags: '--concurrency <count>',
        description: 'Parallel checks (1-4, default 2)',
    })
    parseConcurrency(value: string): string {
        return concurrencyOption(value)
    }
}
