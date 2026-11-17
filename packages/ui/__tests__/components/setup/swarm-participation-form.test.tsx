import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { SwarmConfigView } from '@deployer/contracts-entities'
import {
    SwarmParticipationForm,
    type SwarmParticipationDraft,
} from '@deployer/ui/components/setup/swarm-participation-form'

/**
 * The form offers a context-specific subset of modes and falls back to that subset's first entry when the parent's
 * draft holds a mode the surface does not offer (switching "founding" → "joining" keeps the old draft). The fallback
 * used to be a `!`; these pin that it actually selects the offered mode.
 */
const draft = (
    mode: SwarmParticipationDraft['mode']
): SwarmParticipationDraft => ({
    mode,
    policy: 'auto',
    advertiseAddr: '',
    joinToken: '',
    joinAddrs: '',
})

const policies = [] as unknown as SwarmConfigView['policies']

afterEach(cleanup)

describe('SwarmParticipationForm', () => {
    it('falls back to the only offered mode when the draft holds another (joining)', () => {
        render(
            <SwarmParticipationForm
                initial={draft('create')}
                policies={policies}
                context="joining"
            />
        )

        // `join` is the only offered mode, so its fields are the ones shown …
        expect(screen.getByPlaceholderText('SWMTKN-1-…')).toBeInTheDocument()
        // … and the one-option picker stays hidden, so neither mode button is rendered.
        expect(screen.queryByText('Join a cluster')).toBeNull()
        expect(screen.queryByText('Run a Swarm cluster')).toBeNull()
    })

    it('offers both modes on the edit surface and marks the draft as active', () => {
        render(
            <SwarmParticipationForm
                initial={draft('join')}
                policies={policies}
                context="edit"
            />
        )

        expect(
            screen.getByRole('heading', { name: 'Swarm participation' })
        ).toBeInTheDocument()
        const active = screen
            .getAllByRole('button')
            .filter((b) => b.getAttribute('aria-pressed') === 'true')
        expect(active).toHaveLength(1)
        expect(active[0]).toHaveTextContent('Join a cluster')
    })
})
