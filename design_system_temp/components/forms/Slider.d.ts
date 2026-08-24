import * as React from "react";
/**
 * Range slider with gold fill; controlled or uncontrolled.
 */
export interface SliderProps {
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  defaultValue?: number;
  onChange?: (value: number) => void;
  showValue?: boolean;
  unit?: string;
  disabled?: boolean;
}
export function Slider(props: SliderProps): React.ReactElement;
