import * as React from "react";
/**
 * Tab row; underline (page-level) or contained segmented (local switches).
 */
export interface TabsProps {
  items: { id: string; label: React.ReactNode; icon?: React.ReactNode; disabled?: boolean }[];
  value: string;
  onChange?: (id: string) => void;
  variant?: 'underline' | 'contained';
}
export function Tabs(props: TabsProps): React.ReactElement;
