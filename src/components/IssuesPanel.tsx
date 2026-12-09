import { Copy } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import type { MessageKey } from "../i18n/types";
import type { ConfigIssue, IssueSeverity } from "../engine";
import type { IssueFilter, IssueScope } from "../app/state";
import { MessageText, SourceChip } from "../lib/format";

interface IssuesPanelProps {
  issues: ConfigIssue[];
  counts: { error: number; warning: number; info: number };
  filter: IssueFilter;
  scope: IssueScope;
  issueQuery: string;
  hasParseErrors: boolean;
  onFilter: (filter: IssueFilter) => void;
  onScope: (scope: IssueScope) => void;
  onIssueQuery: (query: string) => void;
  onJump: (issue: ConfigIssue) => void;
  onCopy: (text: string) => void;
}

const SEVERITY_CLASS: Record<IssueSeverity, string> = {
  error: "issue-item--error",
  warning: "issue-item--warning",
  info: "issue-item--info"
};
const SEVERITY_KEY: Record<IssueSeverity, MessageKey> = {
  error: "issues.severity.error",
  warning: "issues.severity.warning",
  info: "issues.severity.info"
};

/**
 * One place for parse errors, misconfigurations, and Gixy-class security checks,
 * each linked to its line in the editor. Severity is expressed by text first; colour only assists.
 */
export function IssuesPanel({
  issues,
  counts,
  filter,
  scope,
  issueQuery,
  hasParseErrors,
  onFilter,
  onScope,
  onIssueQuery,
  onJump,
  onCopy
}: IssuesPanelProps) {
  const { t, message } = useI18n();
  const totalScoped = counts.error + counts.warning + counts.info;

  return (
    <div className="issues" aria-label={t("issues.title")}>
      <div className="issues-header">
        <strong>{scope === "route" ? t("issues.route") : t("issues.all")}</strong>
        <button
          type="button"
          className="issues-scope-toggle"
          aria-label={scope === "route" ? t("issues.allScope") : t("issues.routeScope")}
          onClick={() => onScope(scope === "route" ? "all" : "route")}
        >
          {scope === "route" ? t("issues.all") : t("issues.route")}
        </button>
        <div className="issues-filters" role="group" aria-label={t("issues.filterGroup")}>
          <button
            type="button"
            className={filter === "all" ? "is-active" : ""}
            aria-pressed={filter === "all"}
            aria-label={t("issues.allFilter", { count: totalScoped })}
            onClick={() => onFilter("all")}
          >
            {totalScoped}
          </button>
          <button
            type="button"
            className={`issues-filters__error ${filter === "error" ? "is-active" : ""}`}
            aria-pressed={filter === "error"}
            aria-label={`${t("issues.errors")}: ${counts.error}`}
            title={t("issues.errors")}
            onClick={() => onFilter("error")}
          >
            {counts.error}
          </button>
          <button
            type="button"
            className={`issues-filters__warning ${filter === "warning" ? "is-active" : ""}`}
            aria-pressed={filter === "warning"}
            aria-label={`${t("issues.warnings")}: ${counts.warning}`}
            title={t("issues.warnings")}
            onClick={() => onFilter("warning")}
          >
            {counts.warning}
          </button>
          <button
            type="button"
            className={`issues-filters__info ${filter === "info" ? "is-active" : ""}`}
            aria-pressed={filter === "info"}
            aria-label={`${t("issues.infos")}: ${counts.info}`}
            title={t("issues.infos")}
            onClick={() => onFilter("info")}
          >
            {counts.info}
          </button>
        </div>
        {totalScoped > 3 || issueQuery ? (
          <input
            type="search"
            className="issues-search"
            value={issueQuery}
            placeholder={t("issues.filterPlaceholder")}
            aria-label={t("issues.filterPlaceholder")}
            onChange={(event) => onIssueQuery(event.target.value)}
          />
        ) : null}
      </div>
      <div className="issues-scroll">
        {hasParseErrors ? (
          <p className="issues-parse" role="alert">
            {t("issues.parseError")}
          </p>
        ) : null}
        {issues.length === 0 ? (
          <p className="issues-empty">{t("issues.empty")}</p>
        ) : (
          <ul className="issues-list">
            {issues.map((issue) => (
              <li key={issue.id} className={`issue-item ${SEVERITY_CLASS[issue.severity]}`}>
                <button
                  type="button"
                  className="issue-item__main"
                  onClick={() => onJump(issue)}
                  title={t("issues.jump", { line: issue.loc.line })}
                >
                  <span className="issue-item__meta">
                    <strong className="issue-item__severity">{t(SEVERITY_KEY[issue.severity])}</strong>
                    <SourceChip location={issue.loc} />
                  </span>
                  <span className="issue-item__message">
                    <MessageText text={message({ key: issue.messageKey, params: issue.params })} />
                  </span>
                  {issue.suggestionKey ? (
                    <span className="issue-item__suggestion">
                      <MessageText text={message({ key: issue.suggestionKey, params: issue.params })} />
                    </span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="issue-item__copy"
                  title={t("issues.copyIssue")}
                  aria-label={t("issues.copyIssue")}
                  onClick={() =>
                    onCopy(
                      issue.loc.file
                        ? `${issue.loc.file}:${issue.loc.fileLine ?? issue.loc.line}: ${message({ key: issue.messageKey, params: issue.params })}`
                        : `line ${issue.loc.line}: ${message({ key: issue.messageKey, params: issue.params })}`
                    )
                  }
                >
                  <Copy size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="issues-hint">{t("issues.hint")}</p>
    </div>
  );
}
