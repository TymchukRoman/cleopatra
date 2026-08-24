import * as React from "react";
/**
 * Removable filter/metadata chip.
 */
export interface TagProps {
  icon?: React.ReactNode;
  onRemove?: () => void;
  children?: React.ReactNode;
}
export function Tag(props: TagProps): React.ReactElement;
