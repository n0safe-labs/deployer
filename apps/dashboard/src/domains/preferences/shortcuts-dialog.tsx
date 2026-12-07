'use client'

import { Dialog, DialogContent, Kbd } from '@deployer/ui/dashboard'

import { shortcutGroups } from './shortcuts'

/**
 * The keyboard shortcuts as a dialog, opened by `?` from the shell. It renders the same data as
 * the reference table in Settings, so the two cannot disagree.
 */
export function ShortcutsDialog({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                title="Keyboard shortcuts"
                description="Press ? anywhere to open this list. Shortcuts are ignored while you type."
                size="lg"
            >
                <div className="space-y-5">
                    {shortcutGroups().map((group) => (
                        <section
                            key={group.id}
                            aria-labelledby={`shortcuts-${group.id}`}
                        >
                            <h3
                                id={`shortcuts-${group.id}`}
                                className="mb-2 text-sm font-medium"
                            >
                                {group.title}
                            </h3>
                            <ul className="divide-border border-border divide-y rounded-lg border">
                                {group.items.map((entry) => (
                                    <li
                                        key={entry.label}
                                        className="flex items-center justify-between gap-4 px-3 py-2 text-sm"
                                    >
                                        <span>{entry.label}</span>
                                        <span className="flex shrink-0 items-center gap-1">
                                            {entry.keys.map((key, index) => (
                                                <span
                                                    key={`${key}-${String(index)}`}
                                                    className="flex items-center gap-1"
                                                >
                                                    {index > 0 &&
                                                    entry.sequence === true ? (
                                                        <span className="text-muted-foreground text-xs">
                                                            then
                                                        </span>
                                                    ) : null}
                                                    <Kbd>{key}</Kbd>
                                                </span>
                                            ))}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            </DialogContent>
        </Dialog>
    )
}
