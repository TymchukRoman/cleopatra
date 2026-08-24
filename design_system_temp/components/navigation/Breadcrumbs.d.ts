import * as React from "react";
/**
 * Location trail with diamond separators; last item is the current page.
 */
export interface BreadcrumbsProps {
  items: { label: React.ReactNode; href?: string; onClick?: (e: React.MouseEvent) => void }[];
}
export function Breadcrumbs(props: BreadcrumbsProps): React.ReactElement;
