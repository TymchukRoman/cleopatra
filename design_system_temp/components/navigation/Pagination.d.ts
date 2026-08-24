import * as React from "react";
/**
 * Numbered pager with windowing for long ranges.
 */
export interface PaginationProps {
  page: number;
  pageCount: number;
  onChange?: (page: number) => void;
}
export function Pagination(props: PaginationProps): React.ReactElement;
