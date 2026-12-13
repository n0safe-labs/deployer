'use client'

import { ArrowRight, Inbox } from 'lucide-react'

import { Button, PageFrame, PageHeader, Panel } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { InboxIncidents } from '@/routes'

import { AlertControlPanel } from './_components/alert-control-panel'
import { MaintenancePanel } from './_components/maintenance/maintenance-panel'

/**
 * Alerts → configuration.
 *
 * The incident ledger lives in the inbox, where operators acknowledge, note and
 * resolve it. This page keeps the configuration that decides what pages: rules,
 * silences and maintenance windows. It no longer duplicates the inbox table or
 * the incident sheet.
 */
export default function AlertsPage() {
    return (
        <PageFrame>
            <PageHeader
                title="Alerts"
                description="Rules, silences and maintenance windows. What opened and who is on it live in the inbox."
            />

            <Panel
                title="Incidents"
                description="The operational home for the platform's incident ledger."
                padded
            >
                <div className="flex flex-wrap items-start gap-3">
                    <Inbox
                        aria-hidden
                        className="text-muted-foreground mt-0.5 size-5 shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-3">
                        <p className="text-muted-foreground">
                            An incident opens when the platform pages a
                            notification channel. Acknowledge it, add notes and
                            resolve it under Inbox → Incidents. Rules, silences
                            and maintenance windows below decide which
                            condition, target and severity reaches which
                            channel; they do not duplicate the incident record.
                        </p>
                        <Button asChild variant="secondary">
                            <AppLink href={InboxIncidents()}>
                                Open incidents
                                <ArrowRight aria-hidden />
                            </AppLink>
                        </Button>
                    </div>
                </div>
            </Panel>

            <AlertControlPanel />

            <MaintenancePanel />
        </PageFrame>
    )
}
