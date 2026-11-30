import { createModuleContext } from '@deployer/nest-effect'

import { EnvModule } from '@/config/env/env.module'

import { SessionProxyController } from './session-proxy.controller'

/**
 * The setup UI's proxy half.
 *
 * It owns no wizard state and performs no setup work: every `/setup/*` request
 * is forwarded to the orchestrator, which is the process that owns the gate, the
 * phase, the stream, the cluster and the handover.
 */
export class SessionProxyModule extends createModuleContext({
    imports: [EnvModule],
    controllers: [SessionProxyController],
}) {}
