import * as React from "react";
/**
 * Shimmering placeholder block while content loads.
 */
export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  circle?: boolean;
  style?: React.CSSProperties;
}
export function Skeleton(props: SkeletonProps): React.ReactElement;
