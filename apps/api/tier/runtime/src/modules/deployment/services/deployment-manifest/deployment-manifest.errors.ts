import { RuntimeConflict } from '../../../../core/runtime.errors'

/**
 * C02 — typed refusals for a sealed release manifest.
 *
 * All three are conflicts (409): nothing is wrong with the request, the stored
 * release manifest cannot be trusted or does not describe this attempt. Each carries
 * a `code` a client switches on and a `reason` sentence that STARTS with the code, so
 * a log line is greppable even when only the message survives.
 *
 * The base `RuntimeConflict` (and its `conflict` kind) is not edited: a subclass only
 * narrows what the client can tell apart.
 */
export class DeploymentManifestMissing extends RuntimeConflict {
    readonly code = 'manifest_missing' as const

    constructor(args: { reason: string }) {
        super(args)
    }
}

export class DeploymentManifestTampered extends RuntimeConflict {
    readonly code = 'manifest_tampered' as const

    constructor(args: { reason: string }) {
        super(args)
    }
}

export class DeploymentManifestForeign extends RuntimeConflict {
    readonly code = 'manifest_foreign' as const

    constructor(args: { reason: string }) {
        super(args)
    }
}
