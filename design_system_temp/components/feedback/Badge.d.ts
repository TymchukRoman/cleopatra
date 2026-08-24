import * as React from "react";
/**
 * Small uppercase status pill (cartouche); soft tone-tinted by default.
 */
export interface BadgeProps {
  tone?: 'neutral' | 'gold' | 'nile' | 'ok' | 'warn' | 'danger';
  variant?: 'soft' | 'solid' | 'outline';
  dot?: boolean;
  children?: React.ReactNode;
}
export function Badge(props: BadgeProps): React.ReactElement;
