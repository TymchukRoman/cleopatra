import * as React from "react";
/**
 * Styled native select with gold chevron.
 */
export interface SelectProps {
  options: { value: string; label: string; disabled?: boolean }[];
  placeholder?: string;
  size?: 'sm' | 'md' | 'lg';
  invalid?: boolean;
  disabled?: boolean;
  value?: string;
  defaultValue?: string;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
}
export function Select(props: SelectProps): React.ReactElement;
