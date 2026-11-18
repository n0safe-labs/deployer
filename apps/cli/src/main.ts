#!/usr/bin/env bun
import { Command } from 'commander'

import { apiBase } from './api'
import {
    deploy,
    exec,
    login,
    logs,
    requireCredentials,
    rollback,
    setEnv,
    status,
} from './commands'
import { credentialsPath } from './credentials'

const program = new Command()
    .name('deployer')
    .description('Deployer CLI — talks to the public API only')
    .version('0.1.0')
    .option(
        '--api <url>',
        'API base URL (defaults to the one saved by login, then http://localhost:3001)'
    )

program
    .command('login')
    .description('Authenticate with the device flow')
    .option('--api <url>', 'API base URL')
    .action(async (options: { api?: string }) => {
        const parent = program.opts<{ api?: string }>()
        const credentials = await login(
            options.api ?? parent.api ?? apiBase(null)
        )
        console.log(
            `Logged in as ${credentials.apiUrl} (credentials: ${credentialsPath()})`
        )
    })

program
    .command('status')
    .description('List the projects you can see')
    .action(async () => {
        console.log(await status())
    })

program
    .command('deploy <serviceId>')
    .description('Trigger a deployment')
    .option('-e, --environment <environment>', 'environment name', 'production')
    .action(async (serviceId: string, options: { environment: string }) => {
        console.log(await deploy(serviceId, options.environment))
    })

program
    .command('logs <deploymentId>')
    .description('Print a deployment’s log tail')
    .option('-n, --limit <limit>', 'number of entries', '100')
    .action(async (deploymentId: string, options: { limit: string }) => {
        console.log(await logs(deploymentId, Number(options.limit)))
    })

program
    .command('rollback <deploymentId> [targetDeploymentId]')
    .description('Roll a deployment back to a previous one')
    .action(async (deploymentId: string, target?: string) => {
        console.log(await rollback(deploymentId, target))
    })

program
    .command('exec <containerId> <command...>')
    .description('Run a command inside a container')
    .action(async (containerId: string, command: string[]) => {
        process.stdout.write(await exec(containerId, command))
    })

const env = program.command('env').description('Environment variables')
env.command('set <projectId> <environmentId> <pairs...>')
    .description('Set KEY=VALUE pairs on an environment')
    .action(
        async (projectId: string, environmentId: string, pairs: string[]) => {
            console.log(await setEnv(projectId, environmentId, pairs))
        }
    )

program
    .command('whoami')
    .description('Show which API this CLI is logged in to')
    .action(async () => {
        const credentials = await requireCredentials()
        console.log(
            `${credentials.apiUrl} (token: ${credentials.token !== undefined ? 'yes' : 'cookie'})`
        )
    })

program.parseAsync(process.argv).catch((error: unknown) => {
    console.error(
        `deployer: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exitCode = 1
})
