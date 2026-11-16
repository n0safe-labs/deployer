import {
    Body,
    Controller,
    Get,
    Post,
    Query,
    ServiceUnavailableException,
} from '@nestjs/common'

import type { PersistedSetupState, Phase } from '@deployer/orchestrator'

import { OrchestratorService } from './orchestrator.service'

/**
 * The boot interface.
 *
 * Plain JSON on purpose: every caller is a container entrypoint asking whether it
 * may serve, before any oRPC client exists. It is internal-only (service door,
 * never a public route).
 */
@Controller('orchestrator')
export class OrchestratorController {
    constructor(private readonly orchestrator: OrchestratorService) {}

    @Get('status')
    status() {
        return this.orchestrator.status()
    }

    @Get('gate')
    gate(@Query('service') service: string) {
        return this.orchestrator.gate(service)
    }

    @Post('boot')
    boot() {
        return this.orchestrator.boot()
    }

    @Post('handover')
    handover(
        @Body() body: { setupState?: PersistedSetupState } | undefined
    ) {
        return this.orchestrator.handover(body?.setupState ?? 'setup_done')
    }

    @Post('phase')
    advance(@Body() body: { phase: Phase; detail?: string }) {
        return this.orchestrator.advance(body.phase, body.detail)
    }

    @Get('health')
    health() {
        return { ok: true }
    }

    @Get('ready')
    ready() {
        if (this.orchestrator.status().phase === 'failed') {
            throw new ServiceUnavailableException(
                'Platform convergence failed'
            )
        }
        return { ok: true }
    }
}
