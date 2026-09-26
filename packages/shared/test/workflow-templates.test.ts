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

describe('templates that run on a fresh install (round 3)', () => {
  // Two templates, one of which needs ComfyUI and the other a sensor this
  // machine may not have: nothing to start from that simply works. These
  // need no Docker, and bring the read-only endpoints they call with them.
  const ids = ['top-songs', 'pc-health', 'weather-now', 'release-watch', 'hn-front-page', 'net-check'];

  it('are all there, and every one validates', () => {
    for (const id of ids) {
      const t = workflowTemplate(id);
      expect(t, id).not.toBeNull();
      expect(validateWorkflow(t!.workflow).problems, id).toEqual([]);
    }
  });

  it('bring every endpoint an http node calls, each a GET address, and nothing unused', () => {
    for (const t of WORKFLOW_TEMPLATES) {
      if (t.id === 'imagegen') continue;   // its ComfyUI endpoints are the owner's own
      const called = new Set(validateWorkflow(t.workflow).workflow!.nodes.flatMap((n) => (n.kind === 'http' ? [n.params.endpoint] : [])));
      const brought = new Set((t.endpoints ?? []).map((e) => e.name));
      expect([...called].sort(), t.id).toEqual([...brought].sort());
      for (const e of t.endpoints ?? []) expect(new URL(e.url).protocol, e.name).toBe('https:');
    }
  });

  it('need no sandbox: no script or tool node, so they run without Docker', () => {
    for (const id of ids) {
      const kinds = validateWorkflow(workflowTemplate(id)!.workflow).workflow!.nodes.map((n) => n.kind);
      expect(kinds.filter((k) => k === 'script' || k === 'tool'), id).toEqual([]);
    }
  });

  it('say what they hand back', () => {
    for (const id of ids) expect(validateWorkflow(workflowTemplate(id)!.workflow).workflow!.result, id).toBeTruthy();
  });
});
