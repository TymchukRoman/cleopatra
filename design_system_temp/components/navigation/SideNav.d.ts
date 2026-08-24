import * as React from "react";
/**
 * App sidebar on the sunken obsidian surface: brand header, labeled sections, gold-washed active item.
 */
export interface SideNavProps {
  sections: { label?: React.ReactNode; items: { id: string; label: React.ReactNode; icon?: React.ReactNode; end?: React.ReactNode }[] }[];
  value?: string;
  onChange?: (id: string) => void;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  style?: React.CSSProperties;
}
export function SideNav(props: SideNavProps): React.ReactElement;
