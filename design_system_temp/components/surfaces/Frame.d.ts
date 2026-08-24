import * as React from "react";
/**
 * The signature Cleopatra frame: chamfered corners and a 1px gold gradient border — reserve for one premium moment per view.
 */
export interface FrameProps {
  corners?: 'top' | 'all';
  wash?: boolean;
  chamfer?: number;
  padding?: number | string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}
export function Frame(props: FrameProps): React.ReactElement;
