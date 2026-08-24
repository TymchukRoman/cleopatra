import * as React from "react";
/**
 * Inline contextual message with tone icon; sits inside page flow.
 */
export interface AlertProps {
  tone?: 'info' | 'ok' | 'warn' | 'danger';
  title?: React.ReactNode;
  onDismiss?: () => void;
  children?: React.ReactNode;
}
export function Alert(props: AlertProps): React.ReactElement;
