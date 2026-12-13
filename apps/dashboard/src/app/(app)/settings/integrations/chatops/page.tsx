'use client'

import { InlineAlert, PageHeader } from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'

import { ConnectionsPanel } from './_components/connections-panel'
import { InvocationsPanel } from './_components/invocations-panel'

/**
 * Settings → Integrations → ChatOps.
 *
 * The integrations layout owns the page frame, header and tab strip; this
 * page only stacks its panels. Reads are administrator surface (bindings and
 * the invocation ledger), so a caller without `settings:manage` gets the
 * honest refusal; the server stays the authority either way.
 */
export default function ChatopsPage() {
    const canAdmin = useCan('settings:manage')

    if (!canAdmin) {
        return (
            <>
                <PageHeader
                    title="ChatOps"
                    description="Run platform commands from Slack, Discord or Microsoft Teams."
                />
                <InlineAlert title="Not available to your role">
                    ChatOps connections and their invocation ledger are platform
                    configuration: only a platform administrator can read them.
                </InlineAlert>
            </>
        )
    }

    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                title="ChatOps"
                description="Run platform commands from Slack, Discord or Microsoft Teams. Commands run against the caller's permissions, never the connection's."
            />
            <ConnectionsPanel canAdmin={canAdmin} />
            <InvocationsPanel />
        </div>
    )
}
