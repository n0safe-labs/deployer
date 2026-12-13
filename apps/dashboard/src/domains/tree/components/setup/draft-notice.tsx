'use client'

import { Badge, Button, Skeleton, toast } from '@deployer/ui/dashboard'

import { clearDraft, useServiceDraft } from '../../core/drafts-store'
import { serviceById } from '../../core/path'
import { ANY_SERVICE, blockers } from '../../overview/readiness'
import { useTree } from '../../core/store'

import { RequirementRow } from './requirement-row'
import { useReadiness } from './use-readiness'

/**
 * A marker for a service saved as a draft: it says so, lists what still blocks it with the same
 * inline fixes as the Add service sheet, and offers "Finish setup" once nothing blocks. Renders
 * nothing for a normal service. Drafts are kept in this browser for now, so it says Preview.
 */
export function DraftNotice({ serviceId }: { serviceId: string }) {
    const draft = useServiceDraft(serviceId)
    const { state: current } = useTree()
    const service = serviceById(current, serviceId)
    // Asked again for what the draft was meant to be, in the group it sits in now.
    const { state, apply, context, schema, isPending, requirements } =
        useReadiness(service?.groupId ?? '', draft?.intent ?? ANY_SERVICE)
    if (draft === null || service === undefined) return null

    const open = blockers(requirements)
    const env = { state, apply, context, schema, groupId: service.groupId }

    return (
        <section
            aria-labelledby={`draft-${serviceId}`}
            className="border-border bg-card rounded-lg border"
        >
            <div className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge>Draft</Badge>
                    <h2
                        id={`draft-${serviceId}`}
                        className="font-display text-xl font-semibold"
                    >
                        This service cannot deploy yet
                    </h2>
                </div>
                <Badge title="Drafts are saved in this browser only">
                    Preview
                </Badge>
            </div>
            {isPending ? (
                <div aria-busy="true" className="px-4 py-3">
                    <Skeleton className="w-64 max-w-full" />
                </div>
            ) : open.length > 0 ? (
                <ul className="divide-border divide-y px-4">
                    {open.map((entry) => (
                        <RequirementRow
                            key={entry.id}
                            requirement={entry}
                            env={env}
                        />
                    ))}
                </ul>
            ) : (
                <p className="text-muted-foreground px-4 py-3 text-sm">
                    Everything it needed is in place now.
                </p>
            )}
            <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
                <p className="text-muted-foreground text-sm">
                    {open.length > 0
                        ? 'It will not run until the setup above is finished.'
                        : 'Finish setup to make it a normal service.'}
                </p>
                <Button
                    variant="primary"
                    size="sm"
                    disabled={isPending || open.length > 0}
                    onClick={() => {
                        clearDraft(serviceId)
                        toast(`${service.name} is no longer a draft`)
                    }}
                >
                    Finish setup
                </Button>
            </div>
        </section>
    )
}
