import type { WorkflowDraft } from './workflow.js';

/**
 * Workflows to start from (spec §12). Examples, not magic: each lands as an
 * ordinary workflow the owner edits like any other. The sensor line and the
 * ComfyUI output folder are the two lines a machine differs on.
 *
 * Round 3: six more that run on a fresh install — no Docker, no sensor, no
 * ComfyUI — each proven on the owner's machine before it was written down.
 */
export interface WorkflowTemplate {
  id: string;
  title: string;
  about: string;
  workflow: WorkflowDraft;
  /**
   * The read-only endpoints it calls, registered when the owner saves it,
   * as a draft's proposals are (D-151). Public, keyless, answering without
   * a redirect.
   */
  endpoints?: { name: string; url: string; description: string }[];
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

const at = (x: number, y = 0): { x: number; y: number } => ({ x, y });
const manual = { id: 'start', kind: 'start', label: 'Start', position: at(0), params: { trigger: { kind: 'manual' } } } as const;
const edge = (from: string, to: string, port = 'out'): { from: string; port: 'out' | 'each' | 'done' | 'true' | 'false'; to: string } =>
  ({ from, port: port as 'out', to });

const TOP_SONGS: WorkflowDraft = {
  name: 'top-songs',
  description: 'The ten most played songs today, on a panel and sent to me.',
  inputs: [],
  nodes: [
    manual,
    { id: 'fetch', kind: 'http', label: 'Ask the chart', position: at(260), params: { endpoint: 'apple-top-songs', saveAs: 'text', retries: 2 } },
    { id: 'lines', kind: 'extract', label: 'Top ten', position: at(520), params: { from: 'fetch', json: 'feed.results', each: '{#}. {name} — {artistName}' } },
    { id: 'show', kind: 'overlay', label: 'On a panel', position: at(780, -80), params: { overlay: 'Top songs', overlayKind: 'list', text: '{{ nodes.lines.output }}', mode: 'replace' } },
    { id: 'send', kind: 'notify', label: 'Send it', position: at(780, 80), params: { text: 'Top 10 today:\n{{ nodes.lines.output }}' } },
  ],
  edges: [edge('start', 'fetch'), edge('fetch', 'lines'), edge('lines', 'show'), edge('lines', 'send')],
  result: '{{ nodes.lines.output }}',
};

const PC_HEALTH: WorkflowDraft = {
  name: 'pc-health',
  description: 'CPU load, memory, free space on C: and uptime on a panel; a message when C: runs low.',
  inputs: [],
  nodes: [
    manual,
    { id: 'read', kind: 'shell', label: 'Read the PC', position: at(260), params: { language: 'powershell', timeoutSeconds: 60, script: `$os = Get-CimInstance Win32_OperatingSystem\n$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"\n$load = (Get-CimInstance Win32_Processor).LoadPercentage\n$ram = 100 - [math]::Round($os.FreePhysicalMemory * 100 / $os.TotalVisibleMemorySize)\n$free = [math]::Round($disk.FreeSpace / 1GB)\n$up = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)\n'CPU load: {0} %' -f $load\n'RAM used: {0} %' -f $ram\n'Free on C: {0} GB' -f $free\n'Up for: {0} h' -f $up` } },
    { id: 'show', kind: 'overlay', label: 'On a panel', position: at(520, -100), params: { overlay: 'PC health', overlayKind: 'metrics', text: '{{ nodes.read.output }}', mode: 'replace' } },
    { id: 'free', kind: 'extract', label: 'Free GB on C:', position: at(520, 80), params: { from: 'read', regex: 'Free on C: ([0-9]+) GB', group: 1 } },
    { id: 'low', kind: 'if', label: 'Under 30 GB?', position: at(780, 80), params: { when: { check: 'below', node: 'free', value: 30 } } },
    { id: 'warn', kind: 'notify', label: 'Warn me', position: at(1040, 40), params: { text: 'Disk C: has only {{ nodes.free.output }} GB free.' } },
  ],
  edges: [edge('start', 'read'), edge('read', 'show'), edge('read', 'free'), edge('free', 'low'), edge('low', 'warn', 'true')],
  result: '{{ nodes.read.output }}',
};

const WEATHER_NOW: WorkflowDraft = {
  name: 'weather-now',
  description: 'The temperature and wind where I am, on a panel.',
  inputs: [
    { kind: 'number', name: 'latitude', label: 'Latitude' },
    { kind: 'number', name: 'longitude', label: 'Longitude' },
  ],
  nodes: [
    manual,
    { id: 'fetch', kind: 'http', label: 'Ask Open-Meteo', position: at(260), params: { endpoint: 'open-meteo', saveAs: 'text', retries: 2,
      query: { latitude: '{{ inputs.latitude }}', longitude: '{{ inputs.longitude }}', current: 'temperature_2m,wind_speed_10m' } } },
    { id: 'temp', kind: 'extract', label: 'Temperature', position: at(520, -80), params: { from: 'fetch', json: 'current.temperature_2m' } },
    { id: 'wind', kind: 'extract', label: 'Wind', position: at(520, 80), params: { from: 'fetch', json: 'current.wind_speed_10m' } },
    { id: 'show', kind: 'overlay', label: 'On a panel', position: at(780), params: { overlay: 'Weather', overlayKind: 'metrics', text: 'Temperature: {{ nodes.temp.output }} °C\nWind: {{ nodes.wind.output }} km/h', mode: 'replace' } },
  ],
  edges: [edge('start', 'fetch'), edge('fetch', 'temp'), edge('temp', 'wind'), edge('wind', 'show')],
  result: '{{ nodes.temp.output }} °C, wind {{ nodes.wind.output }} km/h',
};

const RELEASE_WATCH: WorkflowDraft = {
  name: 'release-watch',
  description: 'The latest release of a GitHub repository, added to a Releases panel when it is new.',
  inputs: [
    { kind: 'text', name: 'owner', label: 'Owner', default: 'nodejs' },
    { kind: 'text', name: 'repo', label: 'Repository', default: 'node' },
  ],
  nodes: [
    manual,
    { id: 'fetch', kind: 'http', label: 'Ask GitHub', position: at(260), params: { endpoint: 'github-api', path: 'repos/{{ inputs.owner }}/{{ inputs.repo }}/releases/latest', saveAs: 'text', retries: 2 } },
    { id: 'tag', kind: 'extract', label: 'Release tag', position: at(520), params: { from: 'fetch', json: 'tag_name' } },
    // Only a tag the last run did not see goes on the panel (round 3).
    { id: 'new', kind: 'if', label: 'New since last time?', position: at(780), params: { when: { check: 'changed', node: 'tag' } } },
    { id: 'show', kind: 'overlay', label: 'Keep it on Releases', position: at(1040, -80), params: { overlay: 'Releases', overlayKind: 'metrics', text: '{{ inputs.repo }}: {{ nodes.tag.output }}', mode: 'append' } },
  ],
  edges: [edge('start', 'fetch'), edge('fetch', 'tag'), edge('tag', 'new'), edge('new', 'show', 'true')],
  result: '{{ inputs.owner }}/{{ inputs.repo }}: latest release {{ nodes.tag.output }}',
};

const HN_FRONT_PAGE: WorkflowDraft = {
  name: 'hn-front-page',
  description: 'The ten stories on the Hacker News front page, sent to me.',
  inputs: [],
  nodes: [
    manual,
    { id: 'fetch', kind: 'http', label: 'Ask Hacker News', position: at(260), params: { endpoint: 'hn-search', saveAs: 'text', retries: 2, query: { tags: 'front_page', hitsPerPage: '10' } } },
    { id: 'lines', kind: 'extract', label: 'Titles', position: at(520), params: { from: 'fetch', json: 'hits', each: '{#}. {title}' } },
    { id: 'send', kind: 'notify', label: 'Send it', position: at(780), params: { text: 'Hacker News front page:\n{{ nodes.lines.output }}' } },
  ],
  edges: [edge('start', 'fetch'), edge('fetch', 'lines'), edge('lines', 'send')],
  result: '{{ nodes.lines.output }}',
};

const NET_CHECK: WorkflowDraft = {
  name: 'net-check',
  description: 'Five pings to 1.1.1.1, two seconds apart: the latest on a Network panel, all five kept in a file.',
  inputs: [],
  nodes: [
    manual,
    { id: 'loop', kind: 'repeat', label: 'Five pings', position: at(260), params: { times: 5, everySeconds: 2, collect: 'ms' } },
    { id: 'ping', kind: 'shell', label: 'Ping once', position: at(520, -140), params: { language: 'cmd', script: 'ping -n 1 -w 2000 1.1.1.1', timeoutSeconds: 15, onError: 'continue' } },
    { id: 'ms', kind: 'extract', label: 'Milliseconds', position: at(780, -140), params: { from: 'ping', regex: 'time[=<]([0-9]+)ms', group: 1, onError: 'continue' } },
    { id: 'show', kind: 'overlay', label: 'Latest on Network', position: at(1040, -140), params: { overlay: 'Network', overlayKind: 'metrics', text: 'Ping 1.1.1.1: {{ nodes.ms.output }} ms', mode: 'append' } },
    { id: 'save', kind: 'artifact', label: 'Keep the times', position: at(520, 120), params: { path: 'net-check/pings {{ now }}.txt', content: 'Ping times to 1.1.1.1 in ms, {{ now }}:\n{{ nodes.loop.outputs }}' } },
  ],
  edges: [edge('start', 'loop'), edge('loop', 'ping', 'each'), edge('ping', 'ms'), edge('ms', 'show'), edge('loop', 'save', 'done')],
  result: 'Ping times to 1.1.1.1 in ms:\n{{ nodes.loop.outputs }}',
};

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  { id: 'pc-temperature', title: 'PC temperature', about: 'Two minutes of samples, then the average, minimum and maximum.', workflow: PC_TEMPERATURE },
  { id: 'imagegen', title: 'Image generator', about: 'A prompt in, a picture in the Library, through the local ComfyUI.', workflow: IMAGEGEN },
  { id: 'top-songs', title: 'Top songs today', about: 'The ten most played songs, from Apple Music\'s chart, on a panel and sent to you.', workflow: TOP_SONGS,
    endpoints: [{ name: 'apple-top-songs', url: 'https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json', description: 'The ten most played songs in the US (change us for another country)' }] },
  { id: 'pc-health', title: 'PC health', about: 'CPU, memory, free space and uptime on a panel; a message when C: runs low.', workflow: PC_HEALTH },
  { id: 'weather-now', title: 'Weather now', about: 'Temperature and wind for a latitude and longitude, from Open-Meteo, on a panel.', workflow: WEATHER_NOW,
    endpoints: [{ name: 'open-meteo', url: 'https://api.open-meteo.com/v1/forecast', description: 'Open-Meteo forecast: current conditions for a latitude and longitude' }] },
  { id: 'release-watch', title: 'Release watch', about: 'The latest release of a GitHub repository, on a panel when it is new.', workflow: RELEASE_WATCH,
    endpoints: [{ name: 'github-api', url: 'https://api.github.com', description: 'GitHub REST API, read-only' }] },
  { id: 'hn-front-page', title: 'Hacker News front page', about: 'The ten front-page stories, sent to you.', workflow: HN_FRONT_PAGE,
    endpoints: [{ name: 'hn-search', url: 'https://hn.algolia.com/api/v1/search', description: 'Hacker News search (Algolia)' }] },
  { id: 'net-check', title: 'Network check', about: 'Five pings, the latest on a panel, all five kept in a file.', workflow: NET_CHECK },
];

export function workflowTemplate(id: string): WorkflowTemplate | null {
  return WORKFLOW_TEMPLATES.find((t) => t.id === id) ?? null;
}
