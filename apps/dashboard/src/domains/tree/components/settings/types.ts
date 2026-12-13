import type { Lens, LensChoice } from './lens-model'
import type {
    Availability,
    SchemaContext,
    SettingSpec,
    SettingsSchema,
} from '../../schema/types'
import type { EnvKind, TreeState } from '../../core/types'

/** Applies a change to the tree. `label` is a human sentence ("Set Owner to platform") used by undo toasts. */
export type Apply = (
    change: (current: TreeState) => TreeState,
    label?: string
) => void

/** What every part of the editor needs to read and write one node's settings. */
export interface EditorContext {
    state: TreeState
    apply: Apply
    nodeId: string
    isGroup: boolean
    readOnly: boolean
}

/**
 * The editor context once a schema is known: the specs that are shown on this node (hidden ones are
 * already gone), whether each is editable or disabled and why, the data behind the choices, and the
 * environment the whole page is looking at (the lens, kept in the URL).
 */
export interface SchemaEditorContext extends EditorContext {
    schema: SettingsSchema
    schemaCtx: SchemaContext
    /** The data behind the choices is still being read, so an empty list is not yet an answer. */
    schemaPending: boolean
    /** The environment the page reads and writes: Everywhere, a tier or one named environment. */
    lensValue: Lens
    /** What the pill offers. Empty when the node sees one environment. */
    lensChoices: readonly LensChoice[]
    /** The lens in lower case for sentences ("staging"), or null for Everywhere. */
    lensName: string | null
    /** The scope the settings layer reads and writes for the lens (null is Everywhere). See `scopeOf`. */
    scope: EnvKind | null
    /** The same as `scope`, kept for code written before the lens became a tier or a name. */
    lens: EnvKind | null
    /** Specs shown on this node, in catalogue order. */
    specs: readonly SettingSpec[]
    /** Every shown spec with its availability. A key missing from the map is hidden. */
    availability: ReadonlyMap<string, Availability>
    /** Opens the By environment view (the page's own matrix). */
    showByEnvironment: () => void
}
