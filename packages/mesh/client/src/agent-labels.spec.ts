import { expect, it } from 'vitest'

import {
    AGENT_DRAIN_LABEL,
    AGENT_UPGRADE_FAILED_LABEL,
    AGENT_VERSION_LABEL,
    agentVersionOf,
    isAgentDraining,
} from './agent-labels'

it('reads the drain flag as a fact about the member, not as truthy noise', () => {
    expect(isAgentDraining({ [AGENT_DRAIN_LABEL]: 'true' })).toBe(true)
    expect(isAgentDraining({ [AGENT_DRAIN_LABEL]: '' })).toBe(false)
    expect(isAgentDraining({})).toBe(false)
})

it('reports the build a member publishes, or nothing when it predates reporting', () => {
    expect(agentVersionOf({ [AGENT_VERSION_LABEL]: 'agent:v2' })).toBe(
        'agent:v2'
    )
    expect(agentVersionOf({})).toBe('')
})

it('keeps the labels distinguishable', () => {
    expect(
        new Set([
            AGENT_DRAIN_LABEL,
            AGENT_VERSION_LABEL,
            AGENT_UPGRADE_FAILED_LABEL,
        ]).size
    ).toBe(3)
})
