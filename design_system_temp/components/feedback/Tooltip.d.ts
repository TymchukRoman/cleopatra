import * as React from "react";
/**
 * Hover/focus tooltip for icon buttons and truncated text.
 */
export interface TooltipProps {
  content: React.ReactNode;
  side?: 'top' | 'bottom';
  children: React.ReactNode;
}
export function Tooltip(props: TooltipProps): React.ReactElement;
