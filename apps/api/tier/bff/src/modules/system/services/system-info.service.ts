import { Context, Effect } from 'effect'

import { BFF_CONTRACT_VERSION } from '@deployer/bff-contracts'
import type { SystemInfo } from '@deployer/bff-contracts'
import { PROTOCOL_VERSION } from '@deployer/configurator-protocol'
import { DEPLOYER_VERSION } from '@deployer/shared/core/utils/deployer-version/deployer-version'

/**
 * When this process began serving, for `startedAt`. Module load is the closest
 * honest instant the BFF can report; the process's own start is unobservable from
 * inside it without a bootstrap hook, and a fabricated uptime would be worse.
 */
const STARTED_AT = new Date().toISOString()

class SystemInfoServiceImpl {
    info() {
        return Effect.sync((): SystemInfo => ({
            service: 'bff',
            apiVersion: 1,
            contractVersion: BFF_CONTRACT_VERSION,
            buildVersion: DEPLOYER_VERSION,
            protocolVersion: PROTOCOL_VERSION,
            startedAt: STARTED_AT,
            serverTime: new Date().toISOString(),
        }))
    }
}

export type SystemInfoServiceShape = SystemInfoServiceImpl

export class SystemInfoService extends Context.Service<
    SystemInfoService,
    SystemInfoServiceShape
>()('bff/SystemInfoService') {
    static readonly live = SystemInfoServiceImpl
}
