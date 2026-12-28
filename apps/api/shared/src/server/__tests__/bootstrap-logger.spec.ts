import { ConsoleLogger, Controller, Get, Module } from '@nestjs/common'
import { logger } from '@n0safe-labs/logger'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    bootstrapApiServer,
    bootstrapLogLevels,
    createBootstrapLogger,
} from '../bootstrap'
import { DEPENDENCIES, PreflightModule } from '../preflight'
import { ServiceHealthModule } from '../service-health'

@Controller('probe')
class ProbeController {
    @Get()
    probe(): { ok: boolean } {
        return { ok: true }
    }
}

@Module({
    imports: [
        ServiceHealthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
    ],
    controllers: [ProbeController],
})
class RouteModule {}

describe('createBootstrapLogger', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
    })

    it('suppresses mapped route lines, counts them, and keeps warnings/other logs', () => {
        const log = vi
            .spyOn(ConsoleLogger.prototype, 'log')
            .mockImplementation(() => undefined)
        const warn = vi
            .spyOn(ConsoleLogger.prototype, 'warn')
            .mockImplementation(() => undefined)
        const bootstrapLogger = createBootstrapLogger({ logRoutes: false })

        bootstrapLogger.log('Mapped {/a, GET} route', 'RouterExplorer')
        bootstrapLogger.log('Mapped {/b, POST} route', 'RouterExplorer')
        bootstrapLogger.log('ProbeController {/probe}:', 'RoutesResolver')
        bootstrapLogger.warn('Unsupported host syntax', 'RouterExplorer')
        bootstrapLogger.log('Nest application successfully started', 'NestFactory')

        expect(bootstrapLogger.routeCount()).toBe(2)
        expect(log).toHaveBeenCalledTimes(1)
        expect(log.mock.calls[0]?.[0]).toBe(
            'Nest application successfully started'
        )
        expect(warn).toHaveBeenCalledTimes(1)
    })

    it('passes route lines through when APP_ROUTE_LOG opt-in is set but still counts them', () => {
        const log = vi
            .spyOn(ConsoleLogger.prototype, 'log')
            .mockImplementation(() => undefined)
        const bootstrapLogger = createBootstrapLogger({ logRoutes: true })

        bootstrapLogger.log('Mapped {/a, GET} route', 'RouterExplorer')
        bootstrapLogger.log('Mapped {/b, POST} route', 'RouterExplorer')

        expect(bootstrapLogger.routeCount()).toBe(2)
        expect(log).toHaveBeenCalledTimes(2)
    })

    it('emits one summary INFO line with the route count', () => {
        const info = vi.fn()
        const scope = vi.spyOn(logger, 'scope').mockReturnValue({
            info,
        } as never)
        const bootstrapLogger = createBootstrapLogger({ logRoutes: false })
        bootstrapLogger.log('Mapped {/a, GET} route', 'RouterExplorer')

        bootstrapLogger.emitRouteSummary('bff')

        expect(scope).toHaveBeenCalledTimes(1)
        expect(scope).toHaveBeenCalledWith('bff')
        expect(info).toHaveBeenCalledTimes(1)
        expect(info.mock.calls[0]?.[0]).toBe('1 routes mapped')
    })

    it('formats non-JSON lines with an ISO timestamp, level, and scope', () => {
        vi.stubEnv('LOG_LEVEL', '')
        const write = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true)
        const bootstrapLogger = createBootstrapLogger({ logRoutes: false })

        bootstrapLogger.log('boot message', 'ProbeContext')

        expect(write).toHaveBeenCalledTimes(1)
        const line = String(write.mock.calls[0]?.[0])
        expect(line).toMatch(
            /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/
        )
        expect(line).toContain('LOG')
        expect(line).toContain('ProbeContext')
        expect(line).toContain('boot message')
    })

    it('maps LOG_LEVEL to Nest log levels and ignores unset/invalid values', () => {
        expect(bootstrapLogLevels(undefined)).toBeUndefined()
        expect(bootstrapLogLevels('')).toBeUndefined()
        expect(bootstrapLogLevels('   ')).toBeUndefined()
        expect(bootstrapLogLevels('bogus')).toBeUndefined()
        expect(bootstrapLogLevels(' WARN ')).toEqual([
            'warn',
            'error',
            'fatal',
        ])
        expect(bootstrapLogLevels('debug')).toEqual([
            'debug',
            'log',
            'warn',
            'error',
            'fatal',
        ])
        expect(bootstrapLogLevels('trace')).toEqual([
            'verbose',
            'debug',
            'log',
            'warn',
            'error',
            'fatal',
        ])
        expect(bootstrapLogLevels('info')).toEqual([
            'log',
            'warn',
            'error',
            'fatal',
        ])
        expect(bootstrapLogLevels('fatal')).toEqual(['fatal'])
        expect(bootstrapLogLevels('silent')).toEqual([])
    })

    it('filters bootstrap logs according to LOG_LEVEL', () => {
        vi.stubEnv('LOG_LEVEL', 'warn')
        const write = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true)
        const bootstrapLogger = createBootstrapLogger({ logRoutes: false })

        bootstrapLogger.log('suppressed log', 'Test')
        bootstrapLogger.debug?.('suppressed debug', 'Test')
        bootstrapLogger.verbose?.('suppressed verbose', 'Test')
        bootstrapLogger.warn('visible warn', 'Test')

        expect(write).toHaveBeenCalledTimes(1)
        expect(String(write.mock.calls[0]?.[0])).toContain('visible warn')

        vi.stubEnv('LOG_LEVEL', 'debug')
        write.mockClear()
        const debugLogger = createBootstrapLogger({ logRoutes: false })
        debugLogger.verbose?.('suppressed verbose', 'Test')
        debugLogger.debug?.('visible debug', 'Test')
        debugLogger.log('visible log', 'Test')
        expect(write).toHaveBeenCalledTimes(2)
        const lines = write.mock.calls.map((call) => String(call[0]))
        expect(lines.some((line) => line.includes('visible debug'))).toBe(true)
        expect(lines.some((line) => line.includes('visible log'))).toBe(true)
        expect(lines.some((line) => line.includes('suppressed verbose'))).toBe(
            false
        )
    })

    it('lets setLogLevels override LOG_LEVEL', () => {
        vi.stubEnv('LOG_LEVEL', 'silent')
        const write = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true)
        const bootstrapLogger = createBootstrapLogger({ logRoutes: false })

        bootstrapLogger.log('silenced', 'Test')
        expect(write).not.toHaveBeenCalled()

        bootstrapLogger.setLogLevels?.(['log'])
        bootstrapLogger.log('re-enabled', 'Test')
        expect(write).toHaveBeenCalledTimes(1)
        expect(String(write.mock.calls[0]?.[0])).toContain('re-enabled')
    })

    it('suppresses Nest route-map lines during a real app boot', async () => {
        const log = vi
            .spyOn(ConsoleLogger.prototype, 'log')
            .mockImplementation(() => undefined)
        const app = await bootstrapApiServer({
            rootModule: RouteModule as never,
            port: 0,
            name: 'test-app',
        })
        try {
            const mapped = log.mock.calls.filter(
                (call) =>
                    typeof call[0] === 'string' &&
                    call[0].startsWith('Mapped {')
            )
            expect(mapped).toHaveLength(0)
        } finally {
            await app.close()
        }
    })
})
