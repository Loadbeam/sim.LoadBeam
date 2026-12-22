import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Shared } from "../../scenarios/share.ts";
import type { Exported } from "../../scenarios/terraform.ts";

const FILE_NAME = "loadbeam-proposed.tf";

/** yyyy-mm-dd in the visitor's own time zone. */
const dayOf = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");

/**
 * Comments, strings and block names in their own colours. The text is only
 * ever React text, never HTML, as it holds values from a share link.
 */
function Highlighted({ file }: { file: string }) {
  const lines = file.split("\n");
  return lines.map((text, i) => {
    const key = `${i}:${text}`;
    const end = i < lines.length - 1 ? "\n" : "";
    if (/^\s*#/.test(text)) {
      return (
        <span key={key} className="c">
          {text}
          {end}
        </span>
      );
    }
    const parts: ReactNode[] = [];
    const head = /^(terraform|provider|variable|resource)\b/.exec(text);
    let rest = text;
    if (head) {
      parts.push(
        <span key="k" className="k">
          {head[1]}
        </span>,
      );
      rest = text.slice(head[0].length);
    }
    // Split on string literals, keeping them, so each can take its colour.
    rest.split(/("(?:[^"\\]|\\.)*")/).forEach((piece, n) => {
      parts.push(
        n % 2 === 1 ? (
          <span key={n} className="s">
            {piece}
          </span>
        ) : (
          piece
        ),
      );
    });
    return (
      <span key={key}>
        {parts}
        {end}
      </span>
    );
  });
}

/** A button over the top corner of the code, which stays as the code scrolls. */
export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="copy"
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 2000);
          },
          () => setCopied(false),
        );
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="5" y="5" width="9" height="9" />
        <path d="M11 5V2H2v9h3" />
      </svg>
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function download(file: string) {
  const url = URL.createObjectURL(new Blob([file], { type: "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = FILE_NAME;
  anchor.click();
  // The browser reads it after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

interface Props {
  shared: Shared;
  link: string;
  onBack: () => void;
}

export function ExportStack({ shared, link, onBack }: Props) {
  const [made, setMade] = useState<Exported | "failed" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    let current = true;
    // Only people who export need the generator, so it loads on first use.
    import("../../scenarios/terraform.ts")
      .then(({ exportStack }) =>
        exportStack({
          setup: shared.proposed,
          load: shared.load,
          goal: shared.goal,
          link,
          day: dayOf(new Date()),
        }),
      )
      .then(
        (exported) => current && setMade(exported),
        () => current && setMade("failed"),
      );
    return () => {
      current = false;
    };
  }, [shared, link]);

  const exported = made !== null && made !== "failed" ? made : null;
  const lines = exported ? exported.file.split("\n").length - 1 : 0;
  const size = exported
    ? `${(new TextEncoder().encode(exported.file).length / 1024).toFixed(1)} KB`
    : "";

  return (
    <div className="export">
      <header>
        <div>
          <h2 id="finish-title" ref={heading} tabIndex={-1}>
            Export stack
          </h2>
          <p className="quiet">
            Proposed, exactly as you tuned it, for the AWS provider 6. Nothing
            is created until you run it.
          </p>
        </div>
      </header>

      {made === "failed" && (
        <p role="alert">
          This stack could not be exported. Change a setting, or start again
          from an example.
        </p>
      )}
      {made === null && <p role="status">Writing the file…</p>}

      {exported && (
        <div className="split">
          <div className="about">
            <section>
              <h3>You fill in</h3>
              <p>
                They are variables at the top of the file
                {exported.fillInEverywhere.length > 0 &&
                  `, with ${exported.fillInEverywhere.join(" and ")}`}
                .
              </p>
              <table>
                <tbody>
                  {exported.fillIn.map(({ region, items }) => (
                    <tr key={region}>
                      <th scope="row">{region}</th>
                      <td>{items.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section>
              <h3>From your tuning</h3>
              <ul>
                {exported.tuned.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </section>
            <section>
              <h3>Not in the file</h3>
              <p>
                AWS has no setting for these, so they are listed as comments at
                the top:
              </p>
              <ul>
                {exported.notInFile.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </section>
            <p className="note">
              Security groups, listener rules and tags are yours to add. Run{" "}
              <code>terraform plan</code> and read it before you apply.
            </p>
          </div>

          <div className="code">
            <div className="file">
              <span>{FILE_NAME}</span>
              <span className="quiet">
                {lines} lines, {size}
              </span>
            </div>
            <section className="scroll" aria-label="The Terraform file">
              <CopyButton text={exported.file} />
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling box must be reachable by keyboard to scroll. */}
              <pre tabIndex={0}>
                <Highlighted file={exported.file} />
              </pre>
            </section>
          </div>
        </div>
      )}

      <div className="actions">
        <button
          type="button"
          className="terraform"
          disabled={!exported}
          onClick={() => exported && download(exported.file)}
        >
          Download {FILE_NAME}
        </button>
        <button type="button" className="link" onClick={onBack}>
          Back to Finish
        </button>
        <span className="quiet checked">
          Every example is checked with terraform validate.
        </span>
      </div>
    </div>
  );
}
