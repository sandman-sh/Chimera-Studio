import { createRef } from "react";

/**
 * Stable DOM target for drei <Html> labels. Without it, Html picks its target from R3F's event connection,
 * which changes right after the first labels mount and leaves those labels empty.
 */
export const labelLayer = createRef<HTMLDivElement>() as React.RefObject<HTMLElement>;
