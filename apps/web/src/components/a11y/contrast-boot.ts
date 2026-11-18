/**
 * The high-contrast preference (09 §4 #5, 37 §3) — one attribute, one key.
 *
 * `data-contrast="more"` on <html> switches the token block in `theme.css`.
 * It is deliberately not part of next-themes: that provider owns `class="dark"`,
 * and contrast is an independent axis (a dark high-contrast user needs both).
 *
 * The boot string runs before paint, so the first frame is already in the
 * chosen contrast; a stored `normal` wins over the OS preference, which is how
 * a user who dislikes the OS setting escapes it.
 */
export const CONTRAST_STORAGE_KEY = 'deployer-contrast'

const KEY = JSON.stringify(CONTRAST_STORAGE_KEY)

export const CONTRAST_BOOT_SCRIPT =
    `try{var k=${KEY},v=localStorage.getItem(k),` +
    `m=window.matchMedia&&window.matchMedia('(prefers-contrast: more)').matches;` +
    `if(v==='more'||(v!=='normal'&&m)){document.documentElement.dataset.contrast='more'}}catch(e){}`
