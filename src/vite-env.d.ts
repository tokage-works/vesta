/// <reference types="vite/client" />

/** ISO time the UI was built (vite.config.ts `define`). */
declare const __BUILD_TIME__: string;
/** Short hash of the commit built; "" when git could not tell (vite.config.ts). */
declare const __BUILD_COMMIT__: string;
/** The build had changes not committed. */
declare const __BUILD_DIRTY__: boolean;
