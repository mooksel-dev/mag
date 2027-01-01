import React from "react";
import { createPortal } from "react-dom";
import { api } from "../../preload/api.ts";
import type { PluginOption } from "../../shared/connectors.ts";
import { useLayer } from "./layers.ts";

type PluginOptionsProps = {
  readonly id: string;
  readonly title: string;
  /** Why the last save did not work. */
  readonly failure: string | undefined;
  onClose(): void;
};

/** What a plugin asks for, a key among them. Claude Code keeps the values: a secret in its credential store. */
export const PluginOptions: React.FC<PluginOptionsProps> = (props) => {
  const [options, setOptions] = React.useState<readonly PluginOption[] | null>(null);
  const [values, setValues] = React.useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => void api().invoke("connectors:options", props.id).then(setOptions), [props.id]);
  useLayer(true, props.onClose, true);

  const lacks = (options ?? []).some(o => o.required && !o.set && !values[o.key]?.trim());
  const save = async () => {
    setSaving(true);
    const saved = await api().invoke("connectors:configure", props.id, values);
    setSaving(false);
    if (saved) props.onClose();
  };

  return createPortal(
    <>
      <div className="veil dim" onPointerDown={props.onClose} />
      <form
        className="palette options"
        role="dialog"
        aria-label={`Options of ${props.title}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (!lacks && !saving) void save();
        }}
      >
        <h3>{props.title}</h3>
        {options === null ? <p>Asking the plugin…</p> : options.length === 0 ? <p>It has nothing to fill in.</p> : null}
        {(options ?? []).map((o, i) => {
          const change = (value: string) => setValues({ ...values, [o.key]: value });
          return (
            <label key={o.key}>
              <b>
                {o.title}
                {o.required ? null : <small>optional</small>}
              </b>
              {o.description ? <span>{o.description}</span> : null}
              {o.choices.length > 0
                ? (
                    <select value={values[o.key] ?? o.value} onChange={e => change(e.target.value)}>
                      {["", ...o.choices].map(c => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  )
                : (
                    <input
                      autoFocus={i === 0}
                      type={o.secret ? "password" : "text"}
                      autoComplete="off"
                      spellCheck={false}
                      value={values[o.key] ?? o.value}
                      placeholder={o.secret && o.set ? "Saved; type to replace it" : ""}
                      onChange={e => change(e.target.value)}
                    />
                  )}
            </label>
          );
        })}
        {props.failure ? <p className="bad">{props.failure}</p> : null}
        <div className="btns">
          <button className="btn primary" disabled={saving || lacks || Object.keys(values).length === 0}>
            {saving ? "Saving" : "Save"}
          </button>
          <button type="button" className="btn quiet" onClick={props.onClose}>
            Later
          </button>
        </div>
      </form>
    </>,
    document.body,
  );
};
