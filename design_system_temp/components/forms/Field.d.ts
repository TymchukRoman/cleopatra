import * as React from "react";
/**
 * Label + control + hint/error wrapper; wrap every Input/Select/Textarea in a form.
 */
export interface FieldProps {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  htmlFor?: string;
  children: React.ReactNode;
}
export function Field(props: FieldProps): React.ReactElement;
