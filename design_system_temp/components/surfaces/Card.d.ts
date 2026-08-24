import * as React from "react";
/**
 * Default content surface: hairline border, 12px radius, soft shadow; optional header/footer.
 */
export interface CardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  hover?: boolean;
  padded?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}
export function Card(props: CardProps): React.ReactElement;
