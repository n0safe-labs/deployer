'use client'

import { Button, Disclosure } from '@deployer/ui/dashboard'

import { RequirementRow } from '@/domains/tree/components/setup/requirement-row'
import type { ReadinessView } from '@/domains/tree/components/setup/use-readiness'
import { advice, blockers } from '@/domains/tree/overview/readiness'

/**
 * "Before this can run": what the chosen kind of service still needs in this group, each with its
 * inline fix, so nothing is a silent disabled button. Recommended items sit under a collapsed
 * "Also worth doing". Add service is never refused: when something still blocks, the sheet offers
 * to create the service as a draft instead.
 *
 * `onUseImage` is offered when the missing thing is a git host and the service could start from an
 * image instead. `onChooseGroup` is the way out of a group with no project behind it.
 */
export function SetupBox({
    view,
    groupId,
    onChooseGroup,
    onUseImage,
}: {
    view: ReadinessView
    groupId: string
    onChooseGroup: () => void
    onUseImage: (() => void) | null
}) {
    if (groupId === '') return null
    if (view.isPending) {
        return (
            <p
                role="status"
                aria-busy="true"
                className="text-muted-foreground text-sm"
            >
                Checking what is connected…
            </p>
        )
    }
    const open = blockers(view.requirements)
    const optional = advice(view.requirements)
    const env = {
        state: view.state,
        apply: view.apply,
        context: view.context,
        schema: view.schema,
        groupId,
    }
    const needsGit = open.some((entry) => entry.id === 'source.git')

    return (
        <div className="space-y-3">
            {open.length === 0 ? null : (
                <section
                    aria-labelledby="before-run"
                    className="border-border bg-card rounded-lg border"
                >
                    <div className="border-border flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                        <h3
                            id="before-run"
                            className="font-display text-lg font-semibold"
                        >
                            Before this can run
                        </h3>
                        <span className="text-muted-foreground text-sm">
                            {open.length === 1
                                ? '1 thing'
                                : `${String(open.length)} things`}
                        </span>
                    </div>
                    <ul className="divide-border divide-y px-3">
                        {open.map((entry) => (
                            <RequirementRow
                                key={entry.id}
                                requirement={entry}
                                env={env}
                                action={
                                    entry.id === 'group.backed' ? (
                                        <Button
                                            size="sm"
                                            variant="primary"
                                            onClick={onChooseGroup}
                                        >
                                            Choose another group
                                        </Button>
                                    ) : undefined
                                }
                            />
                        ))}
                    </ul>
                    {needsGit && onUseImage !== null ? (
                        <div className="border-border border-t px-3 py-2">
                            <Button size="sm" onClick={onUseImage}>
                                Start from an image instead
                            </Button>
                            <span className="text-muted-foreground ml-2 text-sm">
                                A public image needs no git host.
                            </span>
                        </div>
                    ) : null}
                </section>
            )}
            {optional.length === 0 ? null : (
                <Disclosure
                    title="Also worth doing"
                    meta={`${String(optional.length)} optional`}
                >
                    <ul className="divide-border divide-y">
                        {optional.map((entry) => (
                            <RequirementRow
                                key={entry.id}
                                requirement={entry}
                                env={env}
                            />
                        ))}
                    </ul>
                </Disclosure>
            )}
        </div>
    )
}
