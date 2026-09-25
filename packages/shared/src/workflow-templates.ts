import type { WorkflowDraft } from './workflow.js';

/**
 * Two workflows to start from (spec §12). Examples, not magic: each lands as an
 * ordinary workflow the owner edits like any other. The sensor line and the
 * ComfyUI output folder are the two lines a machine differs on.
 */
export interface WorkflowTemplate {
  id: string;
  title: string;
  about: string;
  workflow: WorkflowDraft;
}

const PC_TEMPERATURE: WorkflowDraft = {
  name: 'pc-temperature',
  description: 'Sample the CPU temperature for two minutes and report the average, minimum and maximum.',
  inputs: [],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'sample', kind: 'repeat', label: 'Sample', position: { x: 260, y: 0 },
      params: { forSeconds: 120, everySeconds: 10, collect: 'read_sensor' } },
    { id: 'read_sensor', kind: 'shell', label: 'Read sensor', position: { x: 520, y: 140 },
      params: { language: 'powershell', timeoutSeconds: 15,
        script: '$t = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1 -ExpandProperty CurrentTemperature\n[math]::Round($t / 10 - 273.15, 1)' } },
    { id: 'stats', kind: 'script', label: 'Average, min, max', position: { x: 520, y: 0 },
      params: { language: 'python', files: { samples: '{{ nodes.sample.outputs }}' },
        code: 'vals=[float(l) for l in open("/scratch/inputs/samples").read().split() if l.strip()]\nprint(f"{len(vals)} samples: avg {sum(vals)/len(vals):.1f} C, min {min(vals):.1f} C, max {max(vals):.1f} C")' } },
    { id: 'report', kind: 'notify', label: 'Report', position: { x: 780, y: 0 },
      params: { text: 'CPU temperature over two minutes — {{ nodes.stats.output }}' } },
  ],
  edges: [
    { from: 'start', port: 'out', to: 'sample' },
    { from: 'sample', port: 'each', to: 'read_sensor' },
    { from: 'sample', port: 'done', to: 'stats' },
    { from: 'stats', port: 'out', to: 'report' },
  ],
  limits: { wallClockMinutes: 10 },
};

const IMAGEGEN: WorkflowDraft = {
  name: 'imagegen',
  description: 'Generate an image from a prompt with the local ComfyUI and keep it in the Library.',
  inputs: [{ kind: 'text', name: 'prompt', label: 'Prompt' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'queue', kind: 'http', label: 'Queue the prompt', position: { x: 260, y: 0 },
      params: { endpoint: 'comfy-prompt', saveAs: 'text',
        body: '{"prompt": {"3": {"class_type": "KSampler", "inputs": {"seed": 1, "steps": 20, "cfg": 7, "sampler_name": "euler", "scheduler": "normal", "denoise": 1, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}}, "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "v1-5-pruned-emaonly.safetensors"}}, "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 512, "height": 512, "batch_size": 1}}, "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{ inputs.prompt }}", "clip": ["4", 1]}}, "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry, low quality", "clip": ["4", 1]}}, "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}}, "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "cleo", "images": ["8", 0]}}}}' } },
    { id: 'extract_id', kind: 'script', label: 'Read the prompt id', position: { x: 520, y: 0 },
      params: { language: 'python', files: { queued: '{{ nodes.queue.output }}' },
        code: 'import json; print(json.load(open("/scratch/inputs/queued"))["prompt_id"])' } },
    { id: 'poll', kind: 'repeat', label: 'Wait for it', position: { x: 780, y: 0 },
      params: { times: 60, everySeconds: 5, collect: 'check',
        until: { check: 'contains', node: 'check', phrase: '{{ nodes.extract_id.output }}' } } },
    { id: 'check', kind: 'http', label: 'Check the history', position: { x: 1040, y: 140 },
      params: { endpoint: 'comfy-history', saveAs: 'text' } },
    { id: 'keep', kind: 'shell', label: 'Keep the newest picture', position: { x: 1040, y: 0 },
      params: { language: 'powershell', timeoutSeconds: 30,
        script: '$f = Get-ChildItem "$env:USERPROFILE\\ComfyUI\\output\\*.png" | Sort-Object LastWriteTime -Descending | Select-Object -First 1\nNew-Item -ItemType Directory -Force workflows\\imagegen | Out-Null\nCopy-Item $f.FullName workflows\\imagegen\\\nWrite-Output $f.Name' } },
    { id: 'tell', kind: 'notify', label: 'Tell me', position: { x: 1300, y: 0 },
      params: { text: 'Image ready for “{{ inputs.prompt }}” — workflows/imagegen/{{ nodes.keep.output }}' } },
  ],
  edges: [
    { from: 'start', port: 'out', to: 'queue' },
    { from: 'queue', port: 'out', to: 'extract_id' },
    { from: 'extract_id', port: 'out', to: 'poll' },
    { from: 'poll', port: 'each', to: 'check' },
    { from: 'poll', port: 'done', to: 'keep' },
    { from: 'keep', port: 'out', to: 'tell' },
  ],
  limits: { wallClockMinutes: 15 },
};

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  { id: 'pc-temperature', title: 'PC temperature', about: 'Two minutes of samples, then the average, minimum and maximum.', workflow: PC_TEMPERATURE },
  { id: 'imagegen', title: 'Image generator', about: 'A prompt in, a picture in the Library, through the local ComfyUI.', workflow: IMAGEGEN },
];

export function workflowTemplate(id: string): WorkflowTemplate | null {
  return WORKFLOW_TEMPLATES.find((t) => t.id === id) ?? null;
}
