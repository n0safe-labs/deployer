/**
 * PROJ-034 / DEPLOY-105 — per-variable preview scoping.
 *
 * A stored variable row may carry a preview override (`previewValue`) and may be
 * preview-only (`isPreview`). This is the ONE rule for what a preview gets; it
 * lives next to `PreviewEnvOverlayService` because the overlay combines the two
 * maps this function splits.
 *
 * - a STABLE environment: the row's own value, and never a preview-only row;
 * - a PREVIEW environment: the override where one exists (`previewValue`),
 *   otherwise the value; a preview-only row is always preview-scoped;
 * - a FORK preview: nothing is inherited. Only preview-only rows are eligible,
 *   so no value that belongs to production (secret or not) can reach untrusted
 *   code, whatever overlay strategy the caller then applies.
 *
 * Pure: it does no I/O and needs no port.
 */
export type PreviewScopedRow = {
    key: string
    value: string
    isSecret: boolean
    previewValue: string | null
    isPreview: boolean
}

export type SelectedPreviewVariable<T extends PreviewScopedRow> = {
    row: T
    /** The value to use in this scope. */
    value: string
    /** True when the value is preview-scoped (an override or a preview-only row). */
    preview: boolean
}

export function selectPreviewEnvironmentVariables<T extends PreviewScopedRow>(
    rows: readonly T[],
    options: { preview: boolean; fork?: boolean }
): SelectedPreviewVariable<T>[] {
    if (!options.preview) {
        return rows
            .filter((row) => !row.isPreview)
            .map((row) => ({ row, value: row.value, preview: false }))
    }

    // A fork is untrusted: only preview-only rows may cross the boundary.
    const eligible =
        options.fork === true ? rows.filter((row) => row.isPreview) : rows

    return eligible.map((row) => ({
        row,
        value: row.previewValue ?? row.value,
        preview: row.isPreview || row.previewValue !== null,
    }))
}
