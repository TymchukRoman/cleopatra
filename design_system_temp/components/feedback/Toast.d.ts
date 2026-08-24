import * as React from "react";
/**
 * Transient notification card with gold top hairline; position via a fixed container.
 */
export interface ToastProps {
  tone?: 'info' | 'ok' | 'warn' | 'danger';
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
}
export function Toast(props: ToastProps): React.ReactElement;
