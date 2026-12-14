import { describe, expect, it } from 'vitest'

import { parseDeployerConfig } from '../../parse'

import {
    IMPORT_VALUE_PLACEHOLDER,
    hashImportYaml,
    importDeployerConfig,
    isRiskyImportWarning,
    planImportApply,
    renderImportApplyPlan,
    renderImportReport,
    unresolvedImportSecrets,
} from '../index'

const render = `
services:
  - type: web
    name: web
    runtime: node
    repo: https://github.com/acme/web
    healthCheckPath: /healthz
    envVars:
      - key: NODE_ENV
        value: production
      - key: API_TOKEN
        sync: false
      - key: WORKER_URL
        value: "http://worker:3000"
    disks:
      - name: data
        mountPath: /var/data
        sizeGB: 2
    routes:
      - type: rewrite
        source: /a
        destination: /b
  - type: worker
    name: worker
    runtime: node
    repo: https://github.com/acme/worker
`

describe('import apply plan', () => {
    const result = importDeployerConfig('render', render)
    const plan = planImportApply(result)

    it('orders project, group, service, variables and dependencies', () => {
        expect(plan.steps[0]?.phase).toBe('project')
        expect(plan.steps[0]?.target).toBe('Render import')
        expect(plan.steps.some((step) => step.phase === 'group')).toBe(true)
        const serviceSteps = plan.steps.filter(
            (step) => step.phase === 'service'
        )
        expect(serviceSteps.map((step) => step.target)).toEqual([
            'web',
            'worker',
        ])
        expect(
            serviceSteps.every(
                (step) =>
                    step.parallelGroup === 'services:Render import:default'
            )
        ).toBe(true)
        const variableSteps = plan.steps.filter(
            (step) => step.phase === 'environment-variable'
        )
        expect(variableSteps.map((step) => step.target)).toContain(
            'web.API_TOKEN'
        )
        const dependency = plan.steps.find(
            (step) => step.phase === 'dependency'
        )
        expect(dependency?.target).toBe('web -> worker')
        // Every order is unique and ascending.
        expect(plan.steps.map((step) => step.order)).toEqual(
            plan.steps.map((_step, index) => index + 1)
        )
    })

    it('blocks the variables and service that need a value', () => {
        const web = plan.steps.find(
            (step) => step.phase === 'service' && step.target === 'web'
        )
        expect(
            web?.blockedBy.some((reason) => reason.includes('API_TOKEN'))
        ).toBe(true)
        const token = plan.steps.find((step) => step.target === 'web.API_TOKEN')
        expect(token?.blockedBy.length).toBeGreaterThan(0)
        expect(plan.summary.blocked).toBeGreaterThan(0)
        expect(
            plan.risk.some(
                (item) =>
                    item.code === 'import/needs-value' &&
                    item.message.includes('API_TOKEN')
            )
        ).toBe(true)
    })

    it('lists unsupported routes/volumes as risk and never as success', () => {
        expect(plan.risk.some((item) => item.code === 'render/route')).toBe(
            true
        )
        expect(
            plan.risk.some((item) => item.code === 'render/volume-mount')
        ).toBe(true)
        expect(
            isRiskyImportWarning({
                code: 'render/route',
                path: '$.services[0].routes',
                message: 'x',
            })
        ).toBe(true)
        expect(plan.rollback.irreversible.join(' ')).toContain(
            'Volumes created'
        )
    })

    it('states the cutover honestly', () => {
        expect(plan.cutover.statement).toBe(
            'The old provider stays live until the new services are healthy; no data migration is implied.'
        )
        expect(plan.cutover.steps[0]?.action).toBe('create')
        expect(
            plan.cutover.steps.some((step) => step.action === 'shift-traffic')
        ).toBe(true)
        expect(plan.cutover.steps.at(-1)?.target).toBe('old provider')
    })

    it('uses manual cleanup without a previous manifest', () => {
        expect(plan.rollback.strategy).toBe('manual-cleanup')
        expect(plan.rollback.previousManifestYaml).toBeNull()
        expect(plan.rollback.steps[0]?.action).toBe('shift-traffic')
        expect(
            plan.rollback.steps
                .filter((step) => step.action === 'delete-service')
                .map((step) => step.target)
        ).toEqual(['worker', 'web'])
        expect(plan.rollback.irreversible.join(' ')).toContain(
            'no previous manifest snapshot'
        )
    })

    it('re-applies a previous manifest when a snapshot exists', () => {
        const previous = `apiVersion: deployer/v1
kind: DeployerConfig
metadata:
  name: Render import
projects:
  - name: Render import
    groups:
      - name: default
        services: []
`
        const withPrevious = planImportApply(result, {
            previousManifestYaml: previous,
        })
        expect(withPrevious.rollback.strategy).toBe('reapply-previous-manifest')
        expect(withPrevious.rollback.previousManifestYaml).toBe(previous)
        expect(withPrevious.rollback.previousManifestHash).toBe(
            hashImportYaml(previous)
        )
        expect(withPrevious.rollback.steps.map((step) => step.action)).toEqual([
            'plan',
            'apply',
            'verify',
            'shift-traffic',
            'observe',
        ])
    })

    it('hashes the generated YAML deterministically', () => {
        const again = planImportApply(importDeployerConfig('render', render))
        expect(again.planHash).toBe(plan.planHash)
        expect(plan.planHash).toMatch(/^fnv1a64-[0-9a-f]{16}$/)
        expect(hashImportYaml(result.yaml)).toBe(plan.planHash)
        expect(hashImportYaml(`${result.yaml} `)).not.toBe(plan.planHash)
        expect(parseDeployerConfig(result.yaml).kind).toBe('DeployerConfig')
    })

    it('renders the plan without claiming it was applied', () => {
        const report = renderImportApplyPlan(plan)
        expect(report).toContain('APPLY')
        expect(report).toContain('CUTOVER')
        expect(report).toContain('ROLLBACK')
        expect(report).toContain('IRREVERSIBLE')
        expect(report).toContain('No data migration is performed')
        expect(report.toLowerCase()).not.toContain('applied successfully')
        expect(renderImportReport(result)).toContain(
            'APPLY / CUTOVER / ROLLBACK'
        )
    })

    it('reports only secret placeholders as unresolved secrets', () => {
        const unresolved = unresolvedImportSecrets(result)
        expect(unresolved.map((entry) => entry.key)).toContain('API_TOKEN')
        expect(
            unresolved.every(
                (entry) => entry.secret || entry.path.includes('API_TOKEN')
            )
        ).toBe(true)
    })

    it('keeps non-secret placeholders visible', () => {
        const withEmpty = importDeployerConfig(
            'heroku',
            '{"name":"x","repository":"https://github.com/a/b","env":{"EMPTY":{}}}'
        )
        expect(
            withEmpty.config.projects[0]?.groups[0]?.services[0]
                ?.environmentVariables?.[0]?.value
        ).toBe(IMPORT_VALUE_PLACEHOLDER)
    })
})
