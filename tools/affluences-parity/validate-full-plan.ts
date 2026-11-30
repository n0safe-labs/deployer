/**
 * Validate the full import plan against the application's registries.
 *
 *   bun run tools/affluences-parity/validate-full-plan.ts docs/architecture/28b-affluences-full-import-plan.json
 */
import { readFileSync } from 'node:fs'

import { SETTING_SPEC_BY_KEY } from '../../packages/contracts/entities/src/index'
import { parseSecretRef } from '../../packages/capabilities/src/index'

type Service = {
    name: string
    app: string
    group: string
    builder: string
    builderConfig?: Record<string, unknown>
    image: string
    settings: Record<string, unknown>
    env: Record<string, string>
    secretEnv: Record<string, string>
    sidecars: { name: string; image: string }[]
    configFiles: { name: string; target: string; content: string }[]
    environments: Record<string, { image: string }>
}

const ROUTE_NAME_RE = /^[a-z0-9][a-z0-9-]*$/
const PATH_PREFIX_RE = /^\/[A-Za-z0-9/_.-]*$/

const plan = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as {
    projects: {
        tenant: string
        groups: { name: string; services: Service[] }[]
        chains: { name: string; definitions: string[] }[]
        definitions: { name: string }[]
        routes: {
            name: string
            service: string
            externalUrl: string | null
            chains: string[]
            matcher: { hosts: string[]; pathPrefix?: string | null }
        }[]
        schedules: {
            app: string
            service: string
            name: string
            expression: string
            steps: { name: string; image: string; command: string | null }[]
        }[]
    }[]
}

const problems: string[] = []
let services = 0
let settings = 0

for (const project of plan.projects) {
    const definitionNames = new Set(project.definitions.map((d) => d.name))
    const chainNames = new Set(project.chains.map((c) => c.name))
    const serviceNames = new Set(
        project.groups.flatMap((g) => g.services.map((s) => s.name))
    )
    const serviceApps = new Set(
        project.groups.flatMap((g) => g.services.map((s) => s.app))
    )
    for (const chain of project.chains) {
        for (const definition of chain.definitions) {
            if (!definitionNames.has(definition)) {
                problems.push(`${project.tenant}: chain ${chain.name} names unknown definition ${definition}`)
            }
        }
    }
    for (const group of project.groups) {
        for (const service of group.services) {
            services += 1
            if (!serviceNames.has(service.name)) {
                problems.push(`${project.tenant}: unknown service ${service.name}`)
            }
            if (service.group !== group.name) {
                problems.push(`${service.name}: group mismatch`)
            }
            if (service.builder === 'compose' && service.builderConfig?.appName === undefined) {
                problems.push(`${service.name}: compose builder needs builderConfig.appName`)
            }
            for (const sidecar of service.sidecars) {
                if (!sidecar.image) problems.push(`${service.name}: sidecar ${sidecar.name} has no image`)
            }
            for (const file of service.configFiles) {
                if (!file.target.startsWith('/')) {
                    problems.push(`${service.name}: config file ${file.name} target is not absolute`)
                }
            }
            for (const [key, value] of Object.entries(service.secretEnv)) {
                if (parseSecretRef(value) === null) {
                    problems.push(`${service.name}: ${key} is not a secret ref`)
                }
            }
            for (const [key, value] of Object.entries(service.settings)) {
                settings += 1
                const spec = SETTING_SPEC_BY_KEY.get(key)
                if (spec === undefined) {
                    problems.push(`${service.name}: '${key}' is not a declared setting`)
                    continue
                }
                const control = spec.control
                if (
                    (control.kind === 'number' || control.kind === 'quantity') &&
                    (typeof value !== 'number' || !Number.isFinite(value))
                ) {
                    problems.push(`${service.name}: '${key}' must be a number`)
                }
                if (control.kind === 'select' && !control.options.some((o) => o.value === value)) {
                    problems.push(`${service.name}: '${key}' is not an option`)
                }
            }
        }
    }
    const routeNames = new Set<string>()
    const routeKeys = new Set<string>()
    for (const route of project.routes) {
        if (route.name.length > 63 || !ROUTE_NAME_RE.test(route.name)) {
            problems.push(`${route.name}: route name must be lowercase DNS (max 63)`)
        }
        if (routeNames.has(route.name)) {
            problems.push(`${route.name}: duplicate route name`)
        }
        routeNames.add(route.name)
        const pathPrefix = route.matcher.pathPrefix ?? null
        if (
            pathPrefix !== null &&
            (pathPrefix.length > 255 || !PATH_PREFIX_RE.test(pathPrefix))
        ) {
            problems.push(`${route.name}: pathPrefix '${pathPrefix}' is not static`)
        }
        const key = JSON.stringify([
            route.service,
            route.matcher.hosts,
            pathPrefix,
            route.externalUrl,
        ])
        if (routeKeys.has(key)) {
            problems.push(`${route.name}: duplicate route ${key}`)
        }
        routeKeys.add(key)
        if (route.externalUrl === null && !serviceNames.has(route.service)) {
            problems.push(`${route.name}: unknown target service ${route.service}`)
        }
        if (route.externalUrl !== null && !/^https?:\/\//.test(route.externalUrl)) {
            problems.push(`${route.name}: external URL is not http(s)`)
        }
        if (route.externalUrl !== null && route.service === '') {
            problems.push(`${route.name}: external route needs an owning service`)
        }
        if (route.matcher.hosts.length === 0) {
            problems.push(`${route.name}: no hosts`)
        }
        for (const chain of route.chains) {
            if (!chainNames.has(chain)) problems.push(`${route.name}: unknown chain ${chain}`)
        }
    }
    const scheduleNames = new Set<string>()
    for (const schedule of project.schedules) {
        if (scheduleNames.has(schedule.name)) {
            problems.push(`${project.tenant}: duplicate schedule ${schedule.name}`)
        }
        scheduleNames.add(schedule.name)
        if (!schedule.app || !serviceApps.has(schedule.app)) {
            problems.push(`${schedule.name}: app '${schedule.app}' has no service`)
        }
        if (!schedule.service || !serviceNames.has(schedule.service)) {
            problems.push(`${schedule.name}: unknown host service '${schedule.service}'`)
        }
        if (schedule.steps.length === 0) problems.push(`${schedule.name}: no steps`)
        const stepNames = new Set<string>()
        for (const step of schedule.steps) {
            if (stepNames.has(step.name)) problems.push(`${schedule.name}: duplicate step ${step.name}`)
            stepNames.add(step.name)
            if (!step.image) problems.push(`${schedule.name}: step ${step.name} has no image`)
        }
        if (schedule.expression.trim() === '') problems.push(`${schedule.name}: no expression`)
    }
}

console.log(`projects: ${String(plan.projects.length)}`)
console.log(`services: ${String(services)}`)
console.log(`settings: ${String(settings)}`)
console.log(`problems: ${String(problems.length)}`)
for (const problem of problems.slice(0, 20)) console.log(`  - ${problem}`)
process.exit(problems.length === 0 ? 0 : 1)
