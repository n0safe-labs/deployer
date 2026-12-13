'use client'

import { Plus } from 'lucide-react'
import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'

import {
    Button,
    PageFrame,
    PageHeader,
    ReadError,
} from '@deployer/ui/dashboard'

import { CreateServiceSheet } from '@/domains/topology/components/create-service/create-service-sheet'
import { NewGroupSheet } from '@/domains/tree/components/groups-projects/new-group-sheet'
import { NewProjectSheet } from '@/domains/tree/components/groups-projects/new-project-sheet'
import { AttentionList } from '@/domains/tree/components/overview/attention-list'
import { StartingPoints } from '@/domains/tree/components/overview/starting-points'
import { groupHref } from '@/domains/tree/components/path-crumbs'
import { TreeBrowser } from '@/domains/tree/components/tree-browser'
import { attentionOf } from '@/domains/tree/overview/overview'
import { useSchemaContext } from '@/domains/tree/schema/use-schema-context'
import { useTree } from '@/domains/tree/core/store'
import { Groups } from '@/routes'

/** The home of the product: the company as a tree, what needs a look, and where to start. */
export default function GroupsPage() {
    const router = useRouter()
    const { state, ready, isError, refetch } = useTree()
    const [groupOpen, setGroupOpen] = useState(false)
    const [projectOpen, setProjectOpen] = useState(false)
    const [preset, setPreset] = useState<
        'product' | 'team' | 'plain' | undefined
    >(undefined)
    const [serviceOpen, setServiceOpen] = useState(false)

    // The command palette links here with ?new=1 to start a new group.
    useEffect(() => {
        if (new URLSearchParams(window.location.search).get('new') === '1') {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- ?new=1 is only readable in the browser; open the sheet after hydration
            setPreset(undefined)
            setGroupOpen(true)
            router.replace(Groups(), { scroll: false })
        }
    }, [router])

    const { context, isPending: choicesPending } = useSchemaContext()
    const attention = useMemo(
        () =>
            ready
                ? attentionOf(state, {
                      ...context,
                      providersChecked: !choicesPending,
                  })
                : null,
        [ready, state, context, choicesPending]
    )

    const newGroup = () => {
        setPreset(undefined)
        setGroupOpen(true)
    }

    return (
        <PageFrame>
            <PageHeader
                title="Groups"
                description="Your company as a tree of groups and services. Settings flow down from each group."
                actions={
                    <>
                        <Button
                            iconStart={<Plus aria-hidden />}
                            onClick={() => {
                                setServiceOpen(true)
                            }}
                        >
                            Add service
                        </Button>
                        <Button
                            onClick={() => {
                                setProjectOpen(true)
                            }}
                        >
                            New project
                        </Button>
                        <Button
                            variant="primary"
                            iconStart={<Plus aria-hidden />}
                            onClick={newGroup}
                        >
                            New group
                        </Button>
                    </>
                }
            />

            {!ready && isError ? (
                <div className="border-border overflow-hidden rounded-lg border">
                    <ReadError
                        what="the groups"
                        onRetry={() => void refetch()}
                    />
                </div>
            ) : (
                <>
                    <AttentionList items={attention} />

                    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                        <TreeBrowser onNewGroup={newGroup} />
                        <StartingPoints
                            onStart={(next) => {
                                setPreset(next)
                                setGroupOpen(true)
                            }}
                        />
                    </div>
                </>
            )}

            <NewGroupSheet
                open={groupOpen}
                preset={preset}
                onOpenChange={setGroupOpen}
                onCreated={(path, landing) => {
                    // groupHref(path) is a builder-derived in-app route; ?section=ownership is appended dynamically here.
                    router.push(
                        landing === 'settings'
                            ? (`${groupHref(path)}?section=ownership` as Route)
                            : groupHref(path)
                    )
                }}
            />
            <NewProjectSheet open={projectOpen} onOpenChange={setProjectOpen} />
            <CreateServiceSheet
                open={serviceOpen}
                onOpenChange={setServiceOpen}
            />
        </PageFrame>
    )
}
