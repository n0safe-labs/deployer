import { Controller, Get, HttpCode } from '@nestjs/common'

/**
 * Liveness probe used by Deployer and load balancers. Kept outside the oRPC
 * surface so it answers without a session, token or JSON schema validation.
 */
@Controller()
export class HealthController {
    @Get('health')
    @HttpCode(200)
    health(): { readonly status: 'ok' } {
        return { status: 'ok' }
    }
}
