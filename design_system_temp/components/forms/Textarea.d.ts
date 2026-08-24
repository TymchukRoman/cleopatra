import * as React from "react";
/**
 * Multi-line text input; resizes vertically.
 */
export interface TextareaProps {
  rows?: number;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
}
export function Textarea(props: TextareaProps): React.ReactElement;
