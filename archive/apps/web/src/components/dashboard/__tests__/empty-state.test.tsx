import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EmptyState, FilteredEmptyState } from '../EmptyState'

describe('EmptyState variants', () => {
    it('zero: one sentence, one action, no live region', () => {
        const { container } = render(
            <EmptyState
                variant="zero"
                title="No deployments yet"
                reason="Deploy a service to see runs here."
                scope="on atlas-2"
                action={{ label: 'Go to projects' }}
            />
        )
        expect(screen.getByText('No deployments yet')).toBeTruthy()
        expect(screen.getByText(/Deploy a service/)).toBeTruthy()
        expect(screen.getAllByRole('button')).toHaveLength(1)
        expect(container.querySelector('[role="status"]')).toBeNull()
    })

    it('zero: an action gated by capability renders no button', () => {
        render(
            <EmptyState
                variant="zero"
                title="No nodes registered yet"
                reason="Ask an administrator for a join token."
                action={{ label: 'Add a node', can: false }}
            />
        )
        expect(screen.queryAllByRole('button')).toHaveLength(0)
    })

    it('filtered: names the noun and offers Clear', () => {
        render(
            <EmptyState variant="filtered" subject="nodes" onClear={() => {}} />
        )
        expect(screen.getByText('No nodes match these filters')).toBeTruthy()
        expect(screen.getAllByRole('button')).toHaveLength(1)
        expect(screen.getByRole('button').textContent).toBe('Clear filters')
    })

    it('first-run: one action maximum', () => {
        render(
            <EmptyState
                variant="first-run"
                title="No projects yet"
                action={{ label: 'Create your first project' }}
                scope="in this workspace"
            />
        )
        expect(screen.getAllByRole('button')).toHaveLength(1)
    })

    it('denied: names the capability and offers request access', () => {
        render(
            <EmptyState
                variant="denied"
                capability="settings:manage"
                onRequestAccess={() => {}}
            />
        )
        expect(screen.getByText(/settings:manage/)).toBeTruthy()
        expect(screen.getAllByRole('button')).toHaveLength(1)
        expect(screen.getByRole('button').textContent).toBe('Request access')
    })

    it('renders a docs link instead of an action when nothing can change it', () => {
        render(
            <EmptyState
                variant="zero"
                title="No engine activity recorded"
                docsUrl="https://docs.example/engine-activity"
            />
        )
        expect(screen.queryAllByRole('button')).toHaveLength(0)
        expect(screen.getByRole('link').getAttribute('href')).toBe(
            'https://docs.example/engine-activity'
        )
    })

    it('keeps the legacy FilteredEmptyState shape on the same block', () => {
        render(<FilteredEmptyState label="No services match." />)
        expect(screen.getByText('No services match.')).toBeTruthy()
    })
})
