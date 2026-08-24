import * as React from "react";
/**
 * 64px blurred app header; breadcrumbs/title left, search and actions right.
 */
export interface TopBarProps {
  left?: React.ReactNode;
  actions?: React.ReactNode;
  style?: React.CSSProperties;
}
export function TopBar(props: TopBarProps): React.ReactElement;
