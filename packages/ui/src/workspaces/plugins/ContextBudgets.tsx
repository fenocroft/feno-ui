import { useState } from "react";
import type { DaemonInfo } from "../../api/feno-api-types";

const windows = [
  { label: "32k tokens", tokens: 32_768 },
  { label: "64k tokens", tokens: 65_536 },
  { label: "128k tokens", tokens: 131_072 },
];

interface Props {
  budgets: DaemonInfo["token_budgets_per_agent"];
  pluginTokens: Map<string, number> | undefined;
}

export default function ContextBudgets({ budgets, pluginTokens }: Props) {
  const [preview, setPreview] = useState(0);
  const entries = Object.entries(budgets);

  return (
    <section className="panel stack" aria-labelledby="context-budget-title">
      <div className="panel-header cluster">
        <div>
          <h2 id="context-budget-title">Agent context budgets</h2>
          <p className="muted">Context estimates include the memory allowance and whole-plugin schema estimates. Actual runs may expose fewer tools.</p>
        </div>
        <label className="field">
          Context window
          <select value={preview} onChange={(event) => setPreview(Number(event.currentTarget.value))}>
            <option value={0}>Configured per agent</option>
            {windows.map(({ label, tokens }) => <option key={tokens} value={tokens}>{label}</option>)}
          </select>
        </label>
      </div>
      {entries.length === 0 && <p className="muted">The daemon did not report any agent budgets.</p>}
      {entries.map(([agent, budget]) => {
        const segments = [
          { label: "Block A · System", tokens: budget.system_tokens, type: "system" },
          { label: "Stage-1 skills", tokens: budget.skill_tokens, type: "skills" },
          { label: "Daemon tool schemas", tokens: budget.schema_tokens, type: "builtin" },
          { label: "Attached MCP tool schemas", tokens: pluginTokens ? pluginTokens.get(agent) ?? 0 : null, type: "plugins" },
          { label: "Block B · Core memory", tokens: budget.memory_tokens, type: "memory" },
        ];
        const capacity = preview || budget.context_window;
        const total = segments.reduce((sum, entry) => sum + (entry.tokens ?? 0), 0);
        return (
          <article key={agent} className="stack context-budget">
            <div className="cluster">
              <h3>{agent}</h3>
              <span className={`badge${capacity > 0 && total > capacity ? " badge-danger" : ""}`}>
                {!pluginTokens ? "≥" : ""}{total.toLocaleString()}{capacity > 0 ? ` / ${capacity.toLocaleString()}` : ""} tokens
              </span>
              {capacity > 0 && total > capacity && <span className="badge badge-danger">
                {(total - capacity).toLocaleString()} tokens over budget
              </span>}
            </div>
            {capacity > 0 &&
              <div className="context-budget-track" aria-hidden="true">
                {segments.map(({ type, tokens }) => (
                  <span key={type} className={`context-budget-${type}`} style={{ width: `${100 * (tokens ?? 0) / capacity}%` }} />
                ))}
              </div>}
            <ul className="context-budget-legend">
              {segments.map(({ label, tokens, type }) => (
                <li key={type}>
                  <span aria-hidden="true" className={`context-budget-swatch context-budget-${type}`} />
                  {label}: <span className="mono">{tokens?.toLocaleString() ?? "Unavailable"}</span>
                </li>
              ))}
            </ul>
          </article>
        );
      })}
    </section>
  );
}
