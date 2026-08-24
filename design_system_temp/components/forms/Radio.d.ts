import * as React from "react";
/**
 * Radio button with animated gold dot; group by name.
 */
export interface RadioProps {
  label?: React.ReactNode;
  name?: string;
  value?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
}
export function Radio(props: RadioProps): React.ReactElement;
