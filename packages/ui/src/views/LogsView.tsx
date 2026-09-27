import { type ReactElement } from 'react';
import { go } from '../nav.js';
import { api, type AuditEntry } from '../api.js';
import { Loading, Empty, Failed, useResource, detailLine, relative } from './shared.js';
import { PageHead } from '../ui/controls.js';

export function LogsView(): ReactElement {
  const { data, error, loading } = useResource(() => api.audit());

  if (loading) return <Loading rows={8} />;
  if (error) return <Failed reason={error} />;
  if (!data || data.entries.length === 0) {
    return (
      <Empty title="Nothing in the ledger yet" mark="maat"
             action={{ label: 'See what is scheduled', onSelect: () => go('jobs') }}>
        Every consequential action lands here, append-only. It is how you answer
        “what exactly did it do overnight, and why?” at breakfast.
      </Empty>
    );
  }

  return (
    <div className="ledger ledger--wide">
    {/* A title like every other screen (screen review, 2026-09-26). */}
    <PageHead title="Logs" info="Every consequential action, append-only: what ran, what changed, and on whose say-so." />
    <table className="clp-table">
      <thead><tr><th>When</th><th>Action</th><th>Detail</th></tr></thead>
      <tbody>
        {data.entries.map((e: AuditEntry, i: number) => (
          <tr key={i}>
            <td className="clp-num">{relative(e.at)}</td>
            <td className="clp-num">{e.action}</td>
            <td className="clp-num log-detail">{detailLine(e.detail)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}
