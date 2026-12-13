import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * The assistant is advisory. This audit is the proof that the module has no path
 * to an action, a secret store or a write client.
 *
 * A code review can miss one import added in a follow-up; the source walk cannot.
 * The rules are deliberately about NAMES, not semantics: `deploymentContract`
 * carries trigger/cancel/retry/rollback, `secretsProvidersContract` reaches
 * credentials, and the mutation calls would only be reachable through those
 * contracts. `process.env` is banned separately because the configuration
 * resolver must receive an injected environment.
 */
const AI_DIR = path.resolve(import.meta.dirname)

/** Names that would give the assistant the ability to act or read secrets. */
const FORBIDDEN = [
    'deploymentContract',
    'dockerContract',
    'secretsProvidersContract',
    'secrets-provider',
    'serviceRuntimeContract',
    'projectContract',
    'triggerDeployment',
    'rollbackDeployment',
    'retryDeployment',
    '.rollback(',
    '.retry(',
    '.trigger(',
    '.deploy(',
    '.cancel(',
    'process.env',
] as const

function files(): string[] {
    return (readdirSync(AI_DIR, { recursive: true }) as string[])
        .filter((file) => file.endsWith('.ts'))
        .filter((file) => !file.endsWith('.spec.ts'))
}

describe('the AI module import surface', () => {
    it('has files to audit', () => {
        expect(files().length).toBeGreaterThan(5)
    })

    it('never imports an action or secret client', () => {
        for (const file of files()) {
            const source = readFileSync(path.join(AI_DIR, file), 'utf8')
            for (const forbidden of FORBIDDEN) {
                expect(
                    source.includes(forbidden),
                    `${file} mentions ${forbidden}`
                ).toBe(false)
            }
        }
    })

    it('reads the environment through the port, never process.env', () => {
        const offenders = files().filter((file) =>
            readFileSync(path.join(AI_DIR, file), 'utf8').includes(
                'process.env'
            )
        )
        expect(offenders).toEqual([])
    })

    it('imports only the read services it composes', () => {
        const service = files().find((file) =>
            file.endsWith(path.join('services', 'ai.service.ts'))
        )
        expect(service).toBeDefined()
        const source = readFileSync(path.join(AI_DIR, service ?? ''), 'utf8')
        expect(source).toContain('IncidentService')
        expect(source).toContain('ReleasesService')
    })
})
