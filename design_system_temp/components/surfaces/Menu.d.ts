import * as React from "react";
/**
 * Dropdown menu anchored to a trigger; closes on select or outside click.
 */
export interface MenuProps {
  trigger: React.ReactNode;
  items: { label?: React.ReactNode; icon?: React.ReactNode; danger?: boolean; divider?: boolean; onSelect?: () => void }[];
  align?: 'left' | 'right';
  defaultOpen?: boolean;
}
export function Menu(props: MenuProps): React.ReactElement;
