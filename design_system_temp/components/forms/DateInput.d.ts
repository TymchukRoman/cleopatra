import * as React from "react";
/**
 * Native date picker styled to the field system.
 */
export interface DateInputProps {
  size?: 'sm' | 'md' | 'lg';
  invalid?: boolean;
  disabled?: boolean;
  value?: string;
  defaultValue?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
}
export function DateInput(props: DateInputProps): React.ReactElement;
