import type { ReactElement } from 'react';
import { Icon } from '../design/icons.js';
import { agenda, endpoints, links, todos, daily, watches, workflows } from '../api.js';

/**
 * One place to make anything (the CreationManager).
 *
 * Every screen in this product grew its own inline form, and each one was the
 * same mistake at a different size: three full-width inputs and an Add button
 * occupying the top third of a page whose job is to show a list. The Todos
 * screen gave more height to *adding* a task than to the tasks.
 *
 * So creation moves off the pages entirely and into one modal, reached by one
 * button and by `c` from anywhere. The pages get their height back and the
 * forms get room to be forms — a hint under a field, a date picker that is not
 * squeezed into a quarter of a row.
 *
 * ## Why a descriptor rather than seven components
 *
 * Because the seven forms differ in about six fields between them, and the
 * moment they are hand-written they drift: one validates its URL and the next
 * does not, one trims and the next stores the spaces. A field list is small
 * enough to read in one screen, and there is exactly one renderer, so a fix to
 * the way dates behave is a fix everywhere.
 *
 * `submit` is a plain async function per entity, deliberately not generated:
 * the API shapes are genuinely different (a link takes positional arguments, a
 * watch nests a spec) and pretending otherwise would need a mapping layer worth
 * more than the seven calls it replaced.
 */

export type FieldKind =
  | 'text' | 'textarea' | 'url' | 'date' | 'datetime' | 'select' | 'number' | 'tags';

export interface Field {
  name: string;
  label: string;
  kind: FieldKind;
  /** Absent means optional — the opposite of the schema default, on purpose:
   *  most fields on these forms are optional and marking the two that are not
   *  is less noise than marking the eleven that are. */
  required?: boolean;
  placeholder?: string;
  /** Sits under the field. The one place prose is still welcome. */
  hint?: string;
  options?: { value: string; label: string }[];
  default?: string;
  /** Two fields on one line — a priority beside a due date. */
  half?: boolean;
  rows?: number;
}

export type Values = Record<string, string>;

export interface EntityForm {
  id: string;
  label: string;
  /** What the rail groups it under. */
  group: string;
  icon: () => ReactElement;
  /** Under the title in the modal header. One line, no more. */
  hint: string;
  fields: Field[];
  /**
   * What is still needed, when that depends on what else is filled in
   * (round 3): a described workflow needs no name. Overrides `required`.
   */
  needs?: (values: Values) => string[];
  /** Its submit goes somewhere of its own (an editor, a list); the box closes behind it. */
  leaves?: boolean;
  submit: (values: Values) => Promise<void>;
  /** Where to look afterwards, so "created" is not a dead end. */
  destination?: string;
  /**
   * Try it before committing to it (D-62, D-68).
   *
   * The watch form and the endpoint form each had one of these, and both would
   * have been lost when their inline forms moved in here. They are worth
   * keeping: a typo in an endpoint address was otherwise found by a run failing
   * halfway through.
   *
   * Returns the sentence to show, and never throws — a probe that fails has
   * still told you something.
   */
  probe?: {
    label: string;
    ready: (values: Values) => boolean;
    run: (values: Values) => Promise<string>;
  };
}

/** Blank strings are absent, not empty — an empty label is not a label. */
function some(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** A date input gives `YYYY-MM-DD`; the API wants an instant. */
function instant(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const at = new Date(trimmed);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

const PRIORITY = [
  { value: 'must', label: 'Must' },
  { value: 'should', label: 'Should' },
  { value: 'could', label: 'Could' },
];

/**
 * The typed spec a watch is made from.
 *
 * Shared by the probe and the submit deliberately: a "try it" that tested a
 * different spec from the one about to be saved would be worse than no try at
 * all, because it would say yes to a watch that cannot work.
 */
type WatchFor = NonNullable<Parameters<typeof agenda.addTracker>[0]['watchFor']>;

function watchSpec(v: Values): WatchFor {
  const mode = v.mode || 'page';
  const phrase = (v.phrase ?? '').trim();
  const named = some(v.label) ? { label: v.label!.trim() } : {};
  switch (mode) {
    case 'feed': return { mode: 'feed' };
    // The phrase field doubles as the path to narrow to — "/blog" — because a
    // second field for one mode is a field five modes have to explain away.
    case 'pages': return phrase ? { mode: 'pages', under: phrase } : { mode: 'pages' };
    case 'search': return { mode: 'search' };
    case 'phrase-appears': return { mode: 'phrase', op: 'appears', phrase };
    case 'phrase-disappears': return { mode: 'phrase', op: 'disappears', phrase };
    case 'number-below': return { mode: 'number', op: 'below', threshold: Number(phrase), ...named };
    case 'number-above': return { mode: 'number', op: 'above', threshold: Number(phrase), ...named };
    // The whole-page hash: the noisy one, and the default only because it is
    // the one that needs no further question answered.
    default: return { mode: 'page' };
  }
}

export const ENTITY_FORMS: EntityForm[] = [
  {
    id: 'todo',
    label: 'To do',
    group: 'Do',
    icon: Icon.check,
    hint: 'Something to get done. Outlasts being missed, unlike a reminder.',
    destination: 'todos',
    fields: [
      { name: 'title', label: 'What needs doing', kind: 'text', required: true,
        placeholder: 'Renew the domain' },
      { name: 'priority', label: 'Priority', kind: 'select', options: PRIORITY,
        default: 'should', half: true },
      { name: 'dueAt', label: 'Due', kind: 'date', half: true },
      { name: 'estimateMinutes', label: 'Rough size', kind: 'number', half: true,
        placeholder: 'minutes', hint: 'Used when planning a day, never as a deadline.' },
      { name: 'notes', label: 'Notes', kind: 'textarea', rows: 3 },
    ],
    async submit(v) {
      const minutes = Number(v.estimateMinutes);
      await todos.add({
        title: v.title!.trim(),
        priority: (v.priority || 'should') as 'must' | 'should' | 'could',
        ...(some(v.notes) ? { notes: v.notes!.trim() } : {}),
        ...(instant(v.dueAt) ? { dueAt: instant(v.dueAt)! } : {}),
        ...(Number.isFinite(minutes) && minutes > 0 ? { estimateMinutes: minutes } : {}),
      });
    },
  },

  {
    id: 'reminder',
    label: 'Reminder',
    group: 'Do',
    icon: Icon.clock,
    hint: 'Fires once, at a time you pick. Nothing here guesses the time.',
    destination: 'jobs',
    fields: [
      { name: 'what', label: 'Remind me to', kind: 'text', required: true,
        placeholder: 'call the plumber' },
      { name: 'dueAt', label: 'When', kind: 'datetime', required: true,
        hint: 'Picked, never parsed. A reminder set for the wrong Thursday is '
          + 'indistinguishable from one that never fired.' },
    ],
    async submit(v) {
      await agenda.addTracker({
        kind: 'reminder',
        what: v.what!.trim(),
        ...(instant(v.dueAt) ? { dueAt: instant(v.dueAt)! } : {}),
      });
    },
  },

  {
    id: 'link',
    label: 'Link',
    group: 'Keep',
    icon: Icon.link,
    hint: 'Kept, classified, and checked from time to time that it still answers.',
    destination: 'links',
    fields: [
      { name: 'url', label: 'Address', kind: 'url', required: true,
        placeholder: 'https://…' },
      { name: 'label', label: 'Call it', kind: 'text',
        hint: 'Left empty, the page title is used.' },
      { name: 'tags', label: 'Tags', kind: 'tags', placeholder: 'infra, billing' },
    ],
    async submit(v) {
      await links.add(v.url!.trim(), some(v.label), some(v.tags));
    },
  },

  {
    id: 'note',
    label: 'Note',
    group: 'Keep',
    icon: Icon.plus,
    hint: 'A thought, onto today’s page in the Library. Appended, never rewritten.',
    destination: 'library',
    fields: [
      { name: 'text', label: 'Anything', kind: 'textarea', required: true, rows: 5,
        placeholder: 'The boiler service is due in March' },
    ],
    async submit(v) {
      await daily.add(v.text!.trim());
    },
  },

  {
    id: 'watch',
    label: 'Watch',
    group: 'Watch',
    icon: Icon.eye,
    hint: 'A page, and the one change worth telling you about.',
    destination: 'jobs',
    fields: [
      { name: 'url', label: 'Page', kind: 'url', required: true, placeholder: 'https://…' },
      { name: 'mode', label: 'Tell me when', kind: 'select', default: 'page', options: [
        { value: 'page', label: 'Anything on it changes' },
        { value: 'phrase-appears', label: 'A phrase appears' },
        { value: 'phrase-disappears', label: 'A phrase disappears' },
        { value: 'number-below', label: 'A number goes below' },
        { value: 'number-above', label: 'A number goes above' },
        { value: 'feed', label: 'It is a feed, and there is something new' },
        // "A page appeared" is a different question from "this page changed",
        // and the page mode cannot answer it (D-80).
        { value: 'pages', label: 'A new page appears on the site' },
        // The only mode whose subject is a question rather than an address.
        { value: 'search', label: 'Anything new appears anywhere for a search' },
      ] },
      { name: 'phrase', label: 'Phrase or number', kind: 'text',
        hint: 'Ignored for a whole-page or feed watch. For a new-page watch it '
          + 'narrows to a path, like /blog. A whole-page watch fires on adverts '
          + 'and datestamps, which is why the others exist.' },
      { name: 'label', label: 'What the number is', kind: 'text', half: true,
        placeholder: 'price' },
    ],
    /**
     * Try it on the page before committing to it (D-62).
     *
     * A watch whose phrase is not on the page is silent forever and looks
     * exactly like one that is working. Better to find out now.
     */
    probe: {
      label: 'Try it on the page',
      ready: (v) => Boolean((v.url ?? '').trim()),
      run: async (v) => {
        try {
          const seen = await watches.tryWatch(v.url!.trim(), watchSpec(v));
          if (!seen.reachable) return `The page did not answer: ${seen.reason ?? 'nothing came back'}`;
          if (!seen.found) return 'It answered, but nothing there matched what you asked for.';
          return `It answered, and ${seen.describes}${seen.says ? ` — ${seen.says}` : ''}.`;
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      },
    },
    async submit(v) {
      await agenda.addTracker({ kind: 'watch', what: v.url!.trim(), watchFor: watchSpec(v) });
    },
  },

  {
    id: 'follow-up',
    label: 'Follow-up',
    group: 'Do',
    icon: Icon.seal,
    hint: 'Chases you unless it has happened — unlike a reminder, which just fires.',
    destination: 'jobs',
    fields: [
      { name: 'what', label: 'Follow up on', kind: 'text', required: true,
        placeholder: 'the quote from the roofer' },
      { name: 'dueAt', label: 'Chase me after', kind: 'datetime' },
    ],
    async submit(v) {
      await agenda.addTracker({
        kind: 'follow-up',
        what: v.what!.trim(),
        ...(instant(v.dueAt) ? { dueAt: instant(v.dueAt)! } : {}),
      });
    },
  },

  {
    id: 'automation',
    label: 'Automation',
    group: 'Run',
    icon: Icon.refresh,
    hint: 'Work that happens without being asked, on a schedule.',
    destination: 'jobs',
    fields: [
      { name: 'name', label: 'Called', kind: 'text', required: true,
        placeholder: 'morning-summary' },
      { name: 'prompt', label: 'Ask it to', kind: 'textarea', required: true, rows: 4,
        placeholder: 'Summarise anything that changed in the last day.' },
      { name: 'expression', label: 'Schedule', kind: 'text', required: true,
        default: '0 8 * * *', half: true,
        hint: 'Cron. `0 8 * * *` is every morning at eight.' },
      { name: 'deliver', label: 'The answer goes', kind: 'select', half: true,
        default: 'notify', options: [
          { value: 'notify', label: 'To a message' },
          { value: 'artifact', label: 'Into the Library' },
          { value: 'both', label: 'Both' },
        ] },
    ],
    async submit(v) {
      await agenda.addAutomation({
        name: v.name!.trim(),
        prompt: v.prompt!.trim(),
        expression: v.expression!.trim(),
        ...(v.deliver ? { deliver: v.deliver as 'notify' | 'artifact' | 'both' } : {}),
      });
    },
  },

  {
    id: 'workflow',
    label: 'Workflow',
    group: 'Run',
    icon: Icon.flow,
    hint: 'A program of nodes that runs on this PC. Describe it and Cleo drafts it, or draw it yourself.',
    destination: 'workflows',
    leaves: true,
    fields: [
      /*
       * Describing it is the first field of the one form (owner report,
       * round 3): it was a box of its own on the Workflows screen, which a
       * refresh closed while the draft went on without it.
       */
      { name: 'prompt', label: 'Describe it', kind: 'textarea', rows: 4,
        placeholder: 'Check the music charts every morning and send me the top 10.',
        hint: 'Cleo drafts it on the server and it waits in Workflows until you look at it and save it, even if you close this. Leave it empty to draw it yourself.' },
      { name: 'name', label: 'Called', kind: 'text', placeholder: 'pc-temperature', half: true,
        hint: 'Lowercase letters, digits and hyphens: what `cleo run` takes.' },
      { name: 'description', label: 'What it does', kind: 'text', half: true },
    ],
    needs(v) {
      if ((v.prompt ?? '').trim()) return [];
      return [
        ...((v.name ?? '').trim() ? [] : ['Called']),
        ...((v.description ?? '').trim() ? [] : ['What it does']),
      ];
    },
    async submit(v) {
      const prompt = (v.prompt ?? '').trim();
      const name = (v.name ?? '').trim().toLowerCase();
      if (name && !/^[a-z][a-z0-9-]{1,39}$/.test(name)) throw new Error('A name is lowercase letters, digits and hyphens, 2–40 characters.');
      if (prompt) {
        const description = (v.description ?? '').trim();
        const said = [prompt, name ? `Call it "${name}".` : '', description ? `What it does: ${description}` : ''].filter(Boolean).join('\n');
        await workflows.drafts.start({ prompt: said.slice(0, 2_000) });
        window.location.hash = '#/workflows';
        return;
      }
      window.location.hash = `#/workflows/new?name=${encodeURIComponent(name)}`;
    },
  },

  {
    id: 'endpoint',
    label: 'Endpoint',
    group: 'Run',
    icon: Icon.tools,
    hint: 'An address Cleo may call, registered once and reusable.',
    destination: 'tools',
    fields: [
      { name: 'name', label: 'Called', kind: 'text', required: true, half: true,
        placeholder: 'house-sensors' },
      { name: 'method', label: 'Method', kind: 'select', half: true, default: 'GET',
        options: [{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }] },
      { name: 'url', label: 'Address', kind: 'url', required: true, placeholder: 'https://…' },
      { name: 'description', label: 'What it returns', kind: 'text',
        placeholder: 'Temperature and humidity per room' },
    ],
    probe: {
      label: 'Try the address',
      ready: (v) => Boolean((v.url ?? '').trim()),
      run: async (v) => {
        try {
          const seen = await endpoints.try(v.url!.trim());
          if (!seen.answered) return `No answer: ${seen.reason ?? 'nothing came back'}`;
          if (seen.moved) {
            return `It has moved${typeof seen.moved === 'string' ? ` to ${seen.moved}` : ''}`
              + ' — register that address instead. Cleo does not follow redirects.';
          }
          return `It answered ${seen.status}${seen.ok ? '' : ' — reachable, but not happy'}.`;
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      },
    },
    async submit(v) {
      await endpoints.add({
        name: v.name!.trim(),
        url: v.url!.trim(),
        method: v.method || 'GET',
        description: (v.description ?? '').trim(),
      });
    },
  },
];

export const FORM_GROUPS = ['Do', 'Keep', 'Watch', 'Run'];

export function formFor(id: string): EntityForm | undefined {
  return ENTITY_FORMS.find((f) => f.id === id);
}

/** The initial values for a form: defaults, then anything handed in. */
export function initialValues(form: EntityForm, seed: Values = {}): Values {
  const out: Values = {};
  for (const field of form.fields) out[field.name] = field.default ?? '';
  return { ...out, ...seed };
}

/** The names of the required fields that are still empty. */
export function missing(form: EntityForm, values: Values): string[] {
  if (form.needs) return form.needs(values);
  return form.fields
    .filter((f) => f.required && !(values[f.name] ?? '').trim())
    .map((f) => f.label);
}
