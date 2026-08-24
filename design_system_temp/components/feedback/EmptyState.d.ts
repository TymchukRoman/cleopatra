import * as React from "react";
/**
 * Centered empty/zero-data state with chamfered gold emblem, copy and optional action.
 */
export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}
export function EmptyState(props: EmptyStateProps): React.ReactElement;
