import type { MarkdownParts } from "./ui/markdown-view.tsx";
import React from "react";
import { Picture } from "./drawing.tsx";

// A ```mermaid block as its diagram: agents write them in plain text, in answers and in files. mermaid is loaded with the
// first one. A block that does not parse stays the code it is.

const LIGHT = "(prefers-color-scheme: light)";

const useLight = (): boolean => {
  const [light, setLight] = React.useState(() => window.matchMedia(LIGHT).matches);
  React.useEffect(() => {
    const query = window.matchMedia(LIGHT);
    const look = () => setLight(query.matches);
    query.addEventListener("change", look);
    return () => query.removeEventListener("change", look);
  }, []);
  return light;
};

/** mag's colours, for mermaid to make the rest of its own from: it reads plain ones only, no variables. */
const coloursOf = (light: boolean) => ({
  darkMode: !light,
  background: light ? "#ffffff" : "#1d1c22",
  primaryColor: light ? "#f2f2f5" : "#2f2e36",
  primaryTextColor: light ? "#1b1a20" : "#ecebef",
  primaryBorderColor: light ? "#b3b1bb" : "#6b6976",
  secondaryColor: light ? "#e2dff3" : "#383446",
  tertiaryColor: light ? "#f5f5f8" : "#24232a",
  lineColor: light ? "#55535e" : "#aeacb7",
  textColor: light ? "#1b1a20" : "#ecebef",
  noteBkgColor: light ? "#fff8e0" : "#3a3424",
  noteTextColor: light ? "#1b1a20" : "#ecebef",
  noteBorderColor: light ? "#dcae33" : "#8f7736",
  edgeLabelBackground: light ? "#ffffff" : "#1d1c22",
  fontSize: "14px",
});

/** An arrow's words hide the line they lie on; corners are round, as everywhere in mag. */
const STYLE = ".edgeLabel rect, .edgeLabel .background { opacity: 1 !important } .node rect, .cluster rect, rect.actor, rect.note { rx: 8px; ry: 8px }";

let made = 0;

const draw = async (code: string, light: boolean): Promise<string> => {
  const { default: mermaid } = await import("mermaid");
  const id = `mermaid-${++made}`;
  try {
    mermaid.initialize({
      startOnLoad: false,
      // Nothing in the diagram's text becomes a script or a click.
      securityLevel: "strict",
      theme: "base",
      themeVariables: coloursOf(light),
      fontFamily: "system-ui, -apple-system, sans-serif",
      // Words as SVG text: a saved picture opens anywhere.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      fontSize: 14,
      themeCSS: STYLE,
    });
    return (await mermaid.render(id, code)).svg;
  } finally {
    // What it measures with, and its own picture of an error, stay in the page when it fails.
    document.getElementById(`d${id}`)?.remove();
  }
};

const Mermaid: React.FC<{ readonly code: string }> = (props) => {
  const light = useLight();
  const [svg, setSvg] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    draw(props.code, light)
      .then(next => alive && setSvg(next))
      .catch(() => alive && setSvg(null));
    return () => void (alive = false);
  }, [props.code, light]);
  if (svg === null) {
    return (
      <pre>
        <code>{props.code}</code>
      </pre>
    );
  }
  const picture = <div className="mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
  return (
    <Picture title="Diagram" code={svg} large={() => picture}>
      {picture}
    </Picture>
  );
};

/** For Markdown's `parts`: a mermaid block drawn, any other as it is. */
export const codePart: MarkdownParts["code"] = (lang, text) => (lang.toLowerCase() === "mermaid" ? <Mermaid code={text} /> : null);
