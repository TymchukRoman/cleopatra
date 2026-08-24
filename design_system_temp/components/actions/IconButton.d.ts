import * as React from "react";
/**
 * Square icon-only button for toolbars and card actions; label is required for accessibility.
 */
export interface IconButtonProps {
  icon: React.ReactNode;
  label: string;
  variant?: 'ghost' | 'outline' | 'solid';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  onClick?: (e: React.MouseEvent) => void;
}
export function IconButton(props: IconButtonProps): React.ReactElement;
