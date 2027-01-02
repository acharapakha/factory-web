import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ModelSelection } from "../../../actions.ts";
import type { ProjectRow } from "../../../projects.ts";
import type { Board } from "../../../reads.ts";
import { Icon } from "../ui/Icon.tsx";
import { Choice, Line } from "./Line.tsx";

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

const effortFor = ({ selectedEffort, efforts }: Model, previous?: string) =>
  [previous, selectedEffort, "medium"].find((effort) => effort && efforts.includes(effort)) ?? efforts[0];

interface Props {
  catalog: Catalog | undefined;
  selection: ModelSelection;
  current: ModelSelection | undefined;
  legacy: Board["leadAgent"];
  disabled: boolean;
  change: (selection: ModelSelection) => void;
}

export function Models({ catalog, selection, current, legacy, disabled, change }: Props) {
  const add = useRef<HTMLSelectElement>(null);
  /** The line whose effort changed with its model. */
  const [adjusted, setAdjusted] = useState<{ index: number; key: string; effort: string }>();
  const models = catalog?.models ?? [];
  const byKey = new Map(models.map((model) => [keyOf(model.provider, model.id), model]));
  const chosen = new Set(selection.map(({ provider, model }) => keyOf(provider, model)));
  const unavailable = (model: Model) => model.unavailable || (!model.efforts.length && "No effort levels reported");
  const providers = [...new Set(models.map(({ provider }) => provider))];
  /** Every model of the factory under its provider. What can't be chosen says why. */
  const offers = (own?: string) =>
    providers.map((provider) => (
      <optgroup key={provider} label={provider}>
        {models
          .filter((model) => model.provider === provider)
          .map((model) => {
            const key = keyOf(provider, model.id);
            const reason =
              key !== own &&
              (unavailable(model) ||
                (chosen.has(key) && "Already chosen") ||
                (!own && selection.length >= 32 && "32 models chosen"));
            return (
              <option key={key} value={key} disabled={!!reason}>
                {model.name}
                {reason && ` · ${reason}`}
              </option>
            );
          })}
      </optgroup>
    ));
  return (
    <>
      {catalog?.legacyNotice && <p className="small">{catalog.legacyNotice}</p>}
      {catalog?.providerProblems.map(({ provider, reason }) => (
        <p className="small" key={provider}>
          {provider} · {reason}
        </p>
      ))}
      {!catalog && (
        <Line label="Model list">
          <div className="settingValue">Models couldn’t be read.</div>
          <p className="small">The current model settings are kept.</p>
        </Line>
      )}
      {current && (
        <Line label="In use now">
          <div className="settingValue">
            {current
              .map(
                ({ provider, model, effort }) =>
                  `${byKey.get(keyOf(provider, model))?.name ?? model} · ${effortName(effort)}`,
              )
              .join(", ") || "Automatic"}
          </div>
          <p className="small">Open tickets keep these models.</p>
        </Line>
      )}
      {!selection.length && (
        <Line label="Selection" id="models-first">
          <div className="settingValue">
            {catalog ? "Automatic" : legacy ? `${legacy.model} · ${effortName(legacy.effort)}` : "Unknown"}
          </div>
          {catalog && <p className="small">The factory uses its own model settings for this project.</p>}
        </Line>
      )}
      {selection.map(({ provider, model, effort }, index) => {
        const key = keyOf(provider, model);
        const choice = byKey.get(key);
        const name = choice?.name ?? model;
        const offered = choice?.efforts ?? [];
        const notice = choice
          ? unavailable(choice) || choice.discoveryNotice
          : catalog
            ? "No longer listed. Replace or remove this model."
            : "Last known selection";
        const id = `project-model-${index}`;
        const replace = (entry: ModelSelection[number]) =>
          change(selection.map((old, position) => (position === index ? entry : old)));
        return (
          // A replaced model keeps its line, and with it the keyboard.
          // biome-ignore lint/suspicious/noArrayIndexKey: the line is the identity
          <Line key={index} label={`Model ${index + 1}`} htmlFor={id} id={index ? undefined : "models-first"}>
            <div className="modelFields">
              <Choice
                id={id}
                value={key}
                disabled={disabled}
                aria-describedby={`${id}-help`}
                onChange={(event) => {
                  const next = byKey.get(event.currentTarget.value);
                  const level = next && effortFor(next, effort);
                  setAdjusted(
                    next && level && level !== effort
                      ? { index, key: keyOf(next.provider, next.id), effort: level }
                      : undefined,
                  );
                  if (next && level) replace({ provider: next.provider, model: next.id, effort: level });
                }}
              >
                {!choice && (
                  <option value={key} disabled>
                    {name}
                  </option>
                )}
                {offers(key)}
              </Choice>
              <span className="modelEffort" aria-hidden="true">
                Effort
              </span>
              <Choice
                aria-label={`Effort for ${name}`}
                value={effort}
                disabled={disabled || !choice || !!unavailable(choice)}
                onChange={(event) => replace({ provider, model, effort: event.currentTarget.value })}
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
              </Choice>
              <button
                type="button"
                className="plain square"
                aria-label={`Remove ${name}`}
                title={`Remove ${name}`}
                disabled={disabled}
                onClick={() => {
                  flushSync(() => change(selection.filter((_, position) => position !== index)));
                  add.current?.focus();
                }}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
            <p className="small" id={`${id}-help`}>
              {provider}
              {notice && ` · ${notice}`}
              <span role="status">
                {adjusted?.index === index && adjusted.key === key && adjusted.effort === effort && (
                  <span className="orange"> · Effort changed to {effortName(effort)}</span>
                )}
              </span>
            </p>
          </Line>
        );
      })}
      {catalog && (
        <Line>
          <div className="row wrap">
            <span className="settingAdd">
              <Icon name="plus" />
              <select
                aria-label="Add model"
                ref={add}
                value=""
                disabled={disabled}
                onKeyDown={(event) => {
                  // Typing in a closed list would add a model for every letter.
                  if (event.key.length > 1 || event.key === " " || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  event.currentTarget.showPicker();
                }}
                onChange={(event) => {
                  const model = byKey.get(event.currentTarget.value);
                  const effort = model && effortFor(model);
                  if (model && effort) change([...selection, { provider: model.provider, model: model.id, effort }]);
                }}
              >
                <option value="" disabled>
                  Add model
                </option>
                {offers()}
              </select>
            </span>
            {selection.length > 0 && (
              <button
                type="button"
                className="plain"
                title="The factory uses its own model settings for this project."
                disabled={disabled}
                onClick={() => {
                  flushSync(() => change([]));
                  add.current?.focus();
                }}
              >
                Use automatic selection
              </button>
            )}
          </div>
        </Line>
      )}
    </>
  );
}
