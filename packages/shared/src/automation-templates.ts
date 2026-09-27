/**
 * Automations you install and fill in, rather than compose from nothing
 * (D-80, ledger #219).
 *
 * The automate pillar has been complete since D-49 — a name, a cron expression
 * and a prompt, plus failure branches and chaining — and almost nobody writes a
 * second one. The reason is not the feature, it is the blank page: "every
 * Monday at 9, summarise the week" is obvious *once you have seen one*, and
 * before that the box asks you to invent both a schedule and a prompt at the
 * same time, in a product where getting either wrong spends quota unattended.
 *
 * ## They are examples, not magic
 *
 * A template lands as an ordinary automation, editable and deletable like any
 * other. Nothing is hidden behind it and no template can do anything the owner
 * could not have typed — which matters, because a "one-click agent" whose
 * contents you cannot read is exactly the shape of thing this product's
 * approval model exists to refuse.
 *
 * ## What earns a slot
 *
 * Each has to be a job somebody would genuinely want *running unattended*, and
 * has to be safe under the profile it runs in. Nothing here messages anybody,
 * spends money, or writes outside the workspace: the risky half of automation
 * is the half that should stay hand-written, where the owner reads it once.
 *
 * `hour` and `minute` are separated from the expression so the form can offer a
 * time picker instead of asking for cron — nobody should have to know that a
 * five-field string starts with minutes.
 */

export interface AutomationTemplate {
  id: string;
  name: string;
  /** What it is for, in the owner's terms. One line. */
  about: string;
  /** A standard crontab expression. Shown, always, so nothing is hidden. */
  expression: string;
  prompt: string;
  /** Roughly how much of a window one run costs, for the form to warn with. */
  weight: 'light' | 'moderate';
}

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    id: 'week-ahead',
    name: 'The week ahead',
    about: 'Monday morning: what is due, what is overdue, and what is coming.',
    expression: '0 8 * * 1',
    weight: 'light',
    prompt:
      'Look at the calendar for the coming seven days and the open to-dos. '
      + 'Write a short brief: what is fixed this week, what is due, what is '
      + 'already late, and the one thing most worth protecting time for. Be '
      + 'brief — this is read standing up.',
  },
  {
    id: 'week-behind',
    name: 'What actually happened',
    about: 'Friday afternoon: the week read back, from the record rather than memory.',
    expression: '0 17 * * 5',
    weight: 'light',
    prompt:
      'Read back the last seven days from the activity record, the closed '
      + 'to-dos and the check-ins. Say what got finished, what slipped and what '
      + 'has not been touched since Monday. Do not congratulate or console — '
      + 'just say what the record shows.',
  },
  {
    id: 'stale-work',
    name: 'Things going quiet',
    about: 'Finds the open work nothing has happened on for a fortnight.',
    expression: '0 9 * * 3',
    weight: 'light',
    prompt:
      'List the open to-dos with no activity in the last fourteen days. For '
      + 'each, say when it was last touched. Do not suggest what to do about '
      + 'them — the point is that they are invisible, not that they are wrong.',
  },
  {
    id: 'spend-review',
    name: 'Where the quota went',
    about: 'Monthly: which jobs are costing the most, and whether they earn it.',
    expression: '0 9 28 * *',
    weight: 'light',
    prompt:
      'Break the last month of runs down by what raised them and what each '
      + 'cost. Name the three most expensive. Say which of them produced '
      + 'something that was actually opened. Note that local runs carry no '
      + 'price at all — do not report those as free.',
  },
];

export function automationTemplate(id: string): AutomationTemplate | null {
  return AUTOMATION_TEMPLATES.find((t) => t.id === id) ?? null;
}
