import { Context } from 'effect'

import type { EnvService } from '@deployer/shared/config/env/env.module'

/**
 * What the connector (cloudflared) is run with: the image and how many replicas. Read each time the connector is described,
 * so a change applies on the next supervisor sweep.
 */
export type CloudflaredSettingsShape = {
    readonly image: () => string
    readonly replicas: () => number
}

export class CloudflaredSettings extends Context.Service<
    CloudflaredSettings,
    CloudflaredSettingsShape
>()('fleet/CloudflaredSettings') {
    /** The environment is the one value it owns, so it is a constructor argument and the module wires nothing. */
    static readonly live = class CloudflaredSettingsImpl implements CloudflaredSettingsShape {
        constructor(private readonly env: Pick<EnvService, 'get'>) {}

        image(): string {
            return this.env.get('DEPLOYER_CLOUDFLARED_IMAGE')
        }

        /** One connector per node: Cloudflare load-balances across replicas, but a single connector already keeps the tunnel up. */
        replicas(): number {
            return 1
        }
    }
}
