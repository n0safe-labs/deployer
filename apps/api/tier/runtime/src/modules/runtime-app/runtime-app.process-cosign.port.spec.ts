import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    RuntimeAppCosignEnforcePort,
    probeCosignTool,
} from './runtime-app.process-cosign.port'

describe('cosign enforce capability port', () => {
    it('probes the real cosign binary and reports availability', async () => {
        const commands: string[] = []
        const available = await probeCosignTool(async (command, args) => {
            await Promise.resolve()
            commands.push(`${command} ${args.join(' ')}`)
            return {
                code: 0,
                stdout: 'GitVersion: v2.4.0',
                stderr: '',
            }
        })
        expect(commands).toEqual(['cosign version'])
        expect(available).toEqual({ available: true, reason: null })
    })

    it('reports unavailable for missing or failing cosign binaries', async () => {
        const missing = await probeCosignTool(async () => {
            await Promise.resolve()
            return {
                code: 127,
                stdout: '',
                stderr: 'cosign is not installed on this node',
            }
        })
        expect(missing.available).toBe(false)
        expect(missing.reason).toContain('not installed')

        const failing = await probeCosignTool(async () => {
            await Promise.resolve()
            return {
                code: 1,
                stdout: '',
                stderr: 'broken install',
            }
        })
        expect(failing.available).toBe(false)
        expect(failing.reason).toContain('cosign is not usable')

        const throwing = await probeCosignTool(async () => {
            await Promise.resolve()
            throw new Error('spawn failed')
        })
        expect(throwing.available).toBe(false)
        expect(throwing.reason).toContain('spawn failed')
    })

    it('exposes the probe through the live port', async () => {
        const port = new RuntimeAppCosignEnforcePort.live(async () => {
            await Promise.resolve()
            return {
                code: 0,
                stdout: 'cosign version',
                stderr: '',
            }
        })
        const result = await port.probe().pipe(Effect.runPromise)
        expect(result).toEqual({ available: true, reason: null })
    })
})
