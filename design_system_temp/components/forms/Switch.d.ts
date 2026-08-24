import * as React from "react";
/**
 * Toggle for immediate on/off settings; gold when on.
 */
export interface SwitchProps {
  label?: React.ReactNode;
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
}
export function Switch(props: SwitchProps): React.ReactElement;
