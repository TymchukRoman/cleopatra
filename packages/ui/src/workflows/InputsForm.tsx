import type { ReactElement } from 'react';

/**
 * A form built from declared inputs (D-43, D-149).
 *
 * Shared by the tool page and the workflow page: the same four kinds, the
 * same "optional" mark, the same field-level problems. Nothing the author
 * wrote is rendered as markup — labels are text, options are options.
 */
export interface InputSpec {
  kind: 'text' | 'number' | 'select' | 'file';
  name: string; label: string; optional?: boolean | undefined; default?: string | undefined;
  options?: string[] | undefined; accept?: string | undefined;
}

export function InputsForm({ inputs, values, files, problems, onChange, onFile }: {
  inputs: InputSpec[];
  values: Record<string, string>;
  files: Record<string, File>;
  problems: Record<string, string>;
  onChange: (name: string, value: string) => void;
  onFile: (name: string, file: File) => void;
}): ReactElement {
  return (
    <div className="tool-run__fields">
      {inputs.map((input) => {
        const invalid = problems[input.name] ? true : undefined;
        return (
          <label key={input.name} className="tool-field" data-invalid={invalid ? 'true' : undefined}>
            <span className="tool-field__label">
              {input.label}
              {input.optional && <span className="tool-field__optional"> optional</span>}
            </span>
            {input.kind === 'file' && (
              <input className="clp-input" type="file" aria-invalid={invalid} {...(input.accept ? { accept: input.accept } : {})}
                     onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(input.name, f); }} />
            )}
            {input.kind === 'text' && (
              <input className="clp-input" type="text" aria-invalid={invalid} value={values[input.name] ?? input.default ?? ''}
                     onChange={(e) => onChange(input.name, e.target.value)} />
            )}
            {input.kind === 'number' && (
              <input className="clp-input" type="number" aria-invalid={invalid} value={values[input.name] ?? input.default ?? ''}
                     onChange={(e) => onChange(input.name, e.target.value)} />
            )}
            {input.kind === 'select' && (
              <select className="clp-input" aria-invalid={invalid} value={values[input.name] ?? input.default ?? ''}
                      onChange={(e) => onChange(input.name, e.target.value)}>
                <option value="">{input.optional ? 'Leave empty' : 'Choose…'}</option>
                {(input.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            )}
            {files[input.name] && <span className="clp-field__hint">{files[input.name]!.name}</span>}
            {problems[input.name] && <span className="clp-field__error">{problems[input.name]}</span>}
          </label>
        );
      })}
    </div>
  );
}
