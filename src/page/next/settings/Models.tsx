import type { ModelSelection } from "../../../actions.ts";
import type { ProjectRow } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import { clock } from "../../view.ts";

type Catalog = NonNullable<ProjectRow["modelChoices"]>;
type Model = Catalog["models"][number];
const keyOf = (provider: string, model: string) => `${provider}/${model}`;
const effortName = (effort: string) => effort[0]?.toUpperCase() + effort.slice(1);

export function selectedModels(catalog: Catalog | undefined, waiting: boolean): ModelSelection {
  return (catalog?.models ?? []).flatMap(({ provider, id, selectedEffort, waitingEffort }) => {
    const effort = waiting ? waitingEffort : selectedEffort;
    return effort ? [{ provider, model: id, effort }] : [];
  });
}

interface Props {
  catalog: Catalog | undefined;
  selection: ModelSelection;
  current: ModelSelection | undefined;
  legacy: Board["leadAgent"];
  disabled: boolean;
  problem: string | undefined;
  change: (selection: ModelSelection) => void;
}

export function Models({ catalog, selection, current, legacy, disabled, problem, change }: Props) {
  const models = catalog?.models ?? [];
  const byKey = new Map(models.map((model) => [keyOf(model.provider, model.id), model]));
  const chosen = new Set(selection.map(({ provider, model }) => keyOf(provider, model)));
  const unavailable = (model: Model) => model.unavailable || (!model.efforts.length && "No effort levels reported");
  const description = "model-list-status";
  return (
    <>
      <div className="settingStatus small" id={description} role="status">
        {problem ??
          (!catalog
            ? "Models couldn’t be read. The current model settings are kept."
            : catalog.checkedAt
              ? `Checked at ${clock(catalog.checkedAt)}`
              : "Model check time unknown.")}
      </div>
      {catalog?.legacyNotice && <p className="settingsNote small">{catalog.legacyNotice}</p>}
      {catalog?.providerProblems.map(({ provider, reason }) => (
        <p className="settingsNote small" key={provider}>
          {provider} · {reason}
        </p>
      ))}
      {current && (
        <div className="setting settingGrid">
          <strong>In use now</strong>
          <p>
            {current
              .map(
                ({ provider, model, effort }) =>
                  `${byKey.get(keyOf(provider, model))?.name ?? model} · ${provider} · ${effortName(effort)}`,
              )
              .join(", ") || "Automatic"}
            <br />
            <span className="small">Open tickets keep these models.</span>
          </p>
        </div>
      )}
      {!selection.length && (
        <div className="setting settingGrid">
          <strong>Selection</strong>
          <p>{catalog ? "Automatic" : legacy ? `${legacy.model} · ${effortName(legacy.effort)}` : "Unknown"}</p>
        </div>
      )}
      {selection.map(({ provider, model, effort }, index) => {
        const key = keyOf(provider, model);
        const choice = byKey.get(key);
        const name = choice?.name ?? model;
        const offered = choice?.efforts ?? [];
        return (
          <div className="setting settingGrid" key={key}>
            <strong>Model {index + 1}</strong>
            <div className="modelPair">
              <div>
                <span>{name}</span>
                <p className="small">{provider} · Quota unknown</p>
                {choice ? (
                  (unavailable(choice) || choice.discoveryNotice) && (
                    <p className="small">{unavailable(choice) || choice.discoveryNotice}</p>
                  )
                ) : (
                  <p className="small">
                    {catalog ? "No longer listed. Replace or remove this model." : "Last known selection"}
                  </p>
                )}
              </div>
              <label className="modelEffort">
                <span>Effort</span>
                <select
                  aria-label={`Effort for ${name}`}
                  value={effort}
                  disabled={disabled || !choice || !!unavailable(choice)}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    change(selection.map((entry, pos) => (pos === index ? { ...entry, effort: value } : entry)));
                  }}
                >
                  {!offered.includes(effort) && (
                    <option value={effort} disabled>
                      {effortName(effort)} · No longer offered
                    </option>
                  )}
                  {offered.map((level) => (
                    <option key={level} value={level}>
                      {effortName(level)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={disabled}
                onClick={() => change(selection.filter((_, pos) => pos !== index))}
              >
                ×
              </button>
            </div>
          </div>
        );
      })}
      <div className="setting settingGrid">
        <label htmlFor="project-model-choice">
          <strong>Models</strong>
        </label>
        <div>
          <select
            id="project-model-choice"
            aria-label="Add model"
            aria-describedby={description}
            aria-invalid={!!problem}
            value=""
            disabled={disabled || !catalog}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "automatic") return change([]);
              const model = byKey.get(value);
              if (!model || unavailable(model) || chosen.has(value) || selection.length >= 32) return;
              const effort =
                model.selectedEffort && model.efforts.includes(model.selectedEffort)
                  ? model.selectedEffort
                  : model.efforts.includes("medium")
                    ? "medium"
                    : model.efforts[0];
              if (effort) change([...selection, { provider: model.provider, model: model.id, effort }]);
            }}
          >
            <option value="" disabled>
              Add model
            </option>
            <option value="automatic">Automatic</option>
            {models.map((model) => {
              const key = keyOf(model.provider, model.id);
              const reason =
                unavailable(model) ||
                (chosen.has(key) && "Already chosen") ||
                (selection.length >= 32 && "32 models chosen");
              return (
                <option key={key} value={key} disabled={!!reason}>
                  {model.name} · {model.provider} · {reason || "Quota unknown"}
                </option>
              );
            })}
          </select>
          <p className="small">Automatic uses the factory’s model settings for this project.</p>
        </div>
      </div>
    </>
  );
}
