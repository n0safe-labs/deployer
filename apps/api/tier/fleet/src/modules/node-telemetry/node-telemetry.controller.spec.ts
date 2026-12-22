import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { NodeTelemetryController } from './node-telemetry.controller'

const source = readFileSync(
    new URL('./node-telemetry.controller.ts', import.meta.url),
    'utf8'
)

describe('NodeTelemetryController access declarations', () => {
    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(
            new NodeTelemetryController(),
            'nodeTelemetry'
        )
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect([...audit.declared].sort()).toEqual([
            'nodeTelemetry.ingest',
            'nodeTelemetry.inventory',
            'nodeTelemetry.snapshots',
        ])
    })

    it('uses requireSystemActor(fleet) for ingest and Node read access for reads', () => {
        expect(source.match(/@Implement\(/g)).toHaveLength(3)
        expect(
            source.match(/\.use\(requireSystemActor\('fleet'\)\)/g)
        ).toHaveLength(1)
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(2)
        expect(
            source.match(/\.use\(accessRequired\(Node\.can\('read'\)\)\)/g)
        ).toHaveLength(2)
        expect(source.match(/\.use\(accessDelegated\(/g)).toHaveLength(1)
    })
})
