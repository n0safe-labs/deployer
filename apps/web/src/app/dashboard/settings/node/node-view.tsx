'use client'

import { ArrowUpRight } from 'lucide-react'

import { EmptyState, PageHeader, ScopeLabel } from '@/components/dashboard'
import { useNodeStatus } from '@/domains/setup/hooks'
import { useCan } from '@/lib/access/permissions'
import { AuthDashboardNodesNodeId, AuthDashboardSettings } from '@/routes'

import { DatabaseTestCard } from './_components/database-test-card'
import { SettingsSection } from './_components/field'
import { NodeConfigCard } from './_components/node-config-card'

/**
 * Settings → Node configuration.
 *
 * The identity and address of a node belong to Network and its node page, not
 * here: this page is the persisted configuration file, the database test, and a
 * read-only way back to the node record. The gate is the capability the API
 * checks (`settings:manage`), so a custom role holding it can open the page.
 */
function SettingsNodePage() {
    const canManage = useCan('settings:manage')
    const { data: nodeStatus } = useNodeStatus({ enabled: canManage })
    const nodeId = nodeStatus?.nodeId

    return (
        <div className="space-y-8">
            <PageHeader
                eyebrow="Settings"
                title="Node configuration"
                chips={[<ScopeLabel key="scope" scope="node" />]}
                description="The configuration this node loads on startup and the database it uses. Changes are written to the node's file and apply only after the service restarts from the host — this page cannot restart it."
            />

            {!canManage ? (
                <EmptyState
                    variant="denied"
                    capability="settings:manage"
                    reason="Only an account holding this capability can change the node's configuration file."
                    action={{
                        label: 'Back to settings',
                        href: AuthDashboardSettings(),
                    }}
                />
            ) : (
                <>
                    {nodeId ? (
                        <p className="text-sm">
                            <AuthDashboardNodesNodeId.Link
                                nodeId={nodeId}
                                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 underline underline-offset-4"
                            >
                                <span className="font-mono text-xs">
                                    {nodeId}
                                </span>
                                Open this node
                                <ArrowUpRight className="size-3.5" aria-hidden />
                            </AuthDashboardNodesNodeId.Link>
                        </p>
                    ) : null}

                    <SettingsSection
                        title="Configuration file"
                        description="Identity, region, roles and routing defaults persisted for this node. Editing does not restart anything; after saving, restart the service from the host (docker restart <container>) to apply."
                    >
                        <NodeConfigCard />
                    </SettingsSection>

                    <SettingsSection
                        title="Database"
                        description="Verify a database before you commit it to the configuration file."
                    >
                        <DatabaseTestCard />
                    </SettingsSection>
                </>
            )}
        </div>
    )
}

export { SettingsNodePage as SettingsNodeView }
