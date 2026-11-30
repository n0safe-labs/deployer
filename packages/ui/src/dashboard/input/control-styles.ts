/**
 * The skin shared by every text-like control: one height (36px), one radius (8px), a visible
 * rule, and the invalid state carried by the border AND the Field's error message (never colour
 * alone). The 2px focus ring is global; the border just follows it.
 */
export const CONTROL =
    'border-input bg-card text-foreground placeholder:text-muted-foreground aria-invalid:border-fault focus-visible:border-ring w-full rounded-lg border px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50'
