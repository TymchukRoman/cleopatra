import type { ReactElement } from 'react';
import { PageHead } from '../ui/controls.js';

/** The canvas page arrives with the editor; until then the name is a heading. */
export function WorkflowPage({ name }: { name: string }): ReactElement {
  return (
    <section className="page">
      <PageHead title={name} />
    </section>
  );
}
