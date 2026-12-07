import type { SetupRuntimeConfig } from '@/runtime-config'

import { createHostedChannel } from './hosted-channel'
import { createLocalChannel } from './local-channel'

import type { BrowserEnvelopeCodec } from './envelope-codec'
import type { SetupSessionChannel } from './session-channel'

export interface CreateSetupChannelOptions {
    readonly config: SetupRuntimeConfig
    /** Test/embedding seam; hosted mode defaults to the browser E2E codec. */
    readonly codec?: BrowserEnvelopeCodec
}

export function createSetupChannel(
    options: CreateSetupChannelOptions
): SetupSessionChannel {
    return options.config.mode === 'hosted'
        ? createHostedChannel(options)
        : createLocalChannel(options.config)
}

export type { BrowserEnvelopeCodec } from './envelope-codec'
export type { RelayClient } from './hosted-channel'
export type {
    SetupDestinationView,
    SetupEventIterator,
    SetupMeshChannel,
    SetupPreflightReport,
    SetupProbeInput,
    SetupProbeResult,
    SetupSessionChannel,
    SetupSessionClient,
    SetupSessionDraft,
    SetupSessionHealth,
    SetupSnapshot,
    SetupStreamEvent,
    SetupStreamOptions,
    SetupUpdateInput,
    SetupValidationView,
} from './session-channel'
