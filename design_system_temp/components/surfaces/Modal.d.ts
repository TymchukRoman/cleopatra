import * as React from "react";
/**
 * Centered dialog on a blurred scrim with gold top hairline; footer holds actions.
 */
export interface ModalProps {
  open: boolean;
  onClose?: () => void;
  title?: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  children?: React.ReactNode;
}
export function Modal(props: ModalProps): React.ReactElement;
