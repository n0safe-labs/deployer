'use client'

import { ShieldAlert } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'

import { PageHeader, ScopeLabel } from '@/components/dashboard'
import { NodeNetworkConfig } from '@/components/dashboard/system/NodeNetworkConfig'

import { useIsPlatformAdmin } from '../_components/use-is-admin'

import { DatabaseTestCard } from './_components/database-test-card'
import { SettingsSection } from './_components/field'
import { NodeConfigCard } from './_components/node-config-card'

/**
 * Settings → This node. The identity, address, database and persisted
 * configuration of the node serving this dashboard.
 */
function SettingsNodePage() {
    const isAdmin = useIsPlatformAdmin()

    if (!isAdmin) {
        return (
            <Alert>
                <ShieldAlert className="size-4" />
                <AlertTitle>Administrators only</AlertTitle>
                <AlertDescription>
                    Only platform administrators can view or change this
                    node&apos;s configuration.
                </AlertDescription>
            </Alert>
        )
    }

    return (
        <div className="space-y-8">
            <PageHeader
                eyebrow="Settings"
                title="This node"
                badge={<ScopeLabel scope="node" />}
                description="The node serving this dashboard: who it is, how it is reached and which database it uses. Configuration changes are written to the node's file and apply only after the service restarts from the host — this page cannot restart it."
            />

            <SettingsSection
                title="Identity & address"
                description="The address other nodes and clients use to reach this node, and whether it is reachable. The tunnel is a stack-wide setting and lives under Network."
            >
                <NodeNetworkConfig />
            </SettingsSection>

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
        </div>
    )
}

export { SettingsNodePage as SettingsNodeView }
