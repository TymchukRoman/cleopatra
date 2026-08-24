import * as React from "react";
/**
 * Determinate or indeterminate progress bar with brushed-gold fill.
 */
export interface ProgressProps {
  value?: number;
  max?: number;
  size?: 'sm' | 'md' | 'lg';
  indeterminate?: boolean;
  label?: React.ReactNode;
  showValue?: boolean;
}
export function Progress(props: ProgressProps): React.ReactElement;
