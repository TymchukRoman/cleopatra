import { describe, it, expect } from 'vitest';
import { WORKFLOW_TEMPLATES, workflowTemplate } from '../src/workflow-templates.js';
import { validateWorkflow, staticPayloads } from '../src/workflow.js';

describe('the starter workflows', () => {
  it('both validate, because a template that fails validation is a trap', () => {
    for (const t of WORKFLOW_TEMPLATES) {
      const v = validateWorkflow(t.workflow);
      expect(v.problems, t.id).toEqual([]);
      expect(v.ok).toBe(true);
    }
  });

  it('pc-temperature has one static shell node and nothing untrusted reaches it', () => {
    const v = validateWorkflow(workflowTemplate('pc-temperature')!.workflow);
    expect(v.staticPayloads.map((p) => p.node)).toEqual(['read_sensor']);
  });

  it('imagegen keeps its picture with a static script that references nothing', () => {
    const v = validateWorkflow(workflowTemplate('imagegen')!.workflow);
    expect(staticPayloads(v.workflow!).some((p) => p.node === 'keep' && p.kind === 'shell')).toBe(true);
    expect(v.staticPayloads.some((p) => p.node === 'queue')).toBe(false);   // dynamic: asks at run time
  });
});
