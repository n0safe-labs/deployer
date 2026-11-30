/**
 * Validate the import plan against the application's own registry.
 *
 * The plan is not applied (no rows are written), but every service, setting key and value must be
 * something the application would accept: keys must exist in `SETTING_SPECS`, numbers must satisfy
 * their controls, and names must be unique where the UI assumes they are.
 *
 *   bun run tools/affluences-parity/validate-plan.ts docs/architecture/28a-affluences-import-plan.json
 */
import { readFileSync } from 'node:fs'

import { SETTING_SPEC_BY_KEY } from '../../packages/contracts/entities/src/index'

type Service = {
    name: string
    image: string
    type: string
    port: number | null
    replicas: number | null
    settings: Record<string, unknown>
    envKeys: string[]
    secretKeys: string[]
    domains: string[]
    chains: string[]
}

const plan = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as {
    projects: {
        tenant: string
        groups: { name: string; services: Service[] }[]
        environments: { name: string }[]
    }[]
}

const problems: string[] = []
let services = 0
let settings = 0

for (const project of plan.projects) {
    if (project.environments.length < 2) {
        problems.push(`${project.tenant}: expected staging and production`)
    }
    const names = new Set<string>()
    for (const group of project.groups) {
        if (group.name.trim() === '') {
            problems.push(`${project.tenant}: a group has no name`)
        }
        for (const service of group.services) {
            services += 1
            if (names.has(service.name)) {
                problems.push(`${project.tenant}: duplicate service '${service.name}'`)
            }
            names.add(service.name)
            if (!service.image.startsWith('example.invalid/')) {
                problems.push(`${service.name}: image should be the placeholder registry`)
            }
            if (service.port !== null && (service.port < 1 || service.port > 65535)) {
                problems.push(`${service.name}: port ${String(service.port)} is out of range`)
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
                if (
                    control.kind === 'number' &&
                    typeof value === 'number' &&
                    ((control.min !== undefined && value < control.min) ||
                        (control.max !== undefined && value > control.max))
                ) {
                    problems.push(`${service.name}: '${key}' is out of range`)
                }
                if (control.kind === 'select' && !control.options.some((option) => option.value === value)) {
                    problems.push(`${service.name}: '${key}' is not one of its options`)
                }
            }
        }
    }
}

console.log(`projects: ${String(plan.projects.length)}`)
console.log(`services: ${String(services)}`)
console.log(`settings: ${String(settings)}`)
console.log(`problems: ${String(problems.length)}`)
for (const problem of problems.slice(0, 20)) console.log(`  - ${problem}`)
process.exit(problems.length === 0 ? 0 : 1)
