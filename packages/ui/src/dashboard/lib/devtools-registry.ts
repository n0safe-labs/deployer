/**
 * Tiny registry for the dashboard's own TanStack Devtools panels.
 *
 * TanStack publishes devtools for Table, Form, Pacer and Hotkeys but not for Charts, Virtual or
 * Highlight. Rather than leave those integrations without a panel, their components publish a
 * short record here and the dashboard renders the three panels in the same unified devtools
 * shell. Records are plain data and the store is module-level, so the panels can live outside the
 * component that registered them (the devtools host mounts in its own React tree).
 */

export type DevtoolsField = string | number | boolean | undefined

export interface DevtoolsRecord {
    /** Stable per mounted component; usually `useId()`. */
    id: string
    /** What the person sees first: a chart title, a log label, a code block label. */
    title: string
    fields: Readonly<Record<string, DevtoolsField>>
}

export class DevtoolsRegistry {
    #records = new Map<string, DevtoolsRecord>()
    #snapshot: readonly DevtoolsRecord[] = []
    #listeners = new Set<() => void>()

    readonly subscribe = (listener: () => void): (() => void) => {
        this.#listeners.add(listener)
        return () => {
            this.#listeners.delete(listener)
        }
    }

    readonly getSnapshot = (): readonly DevtoolsRecord[] => this.#snapshot

    register(record: DevtoolsRecord): void {
        this.#records.set(record.id, record)
        this.#publish()
    }

    unregister(id: string): void {
        if (this.#records.delete(id)) this.#publish()
    }

    #publish(): void {
        this.#snapshot = [...this.#records.values()].sort((a, b) =>
            a.title.localeCompare(b.title)
        )
        for (const listener of this.#listeners) listener()
    }
}

export const chartDevtools = new DevtoolsRegistry()
export const virtualDevtools = new DevtoolsRegistry()
export const highlightDevtools = new DevtoolsRegistry()
