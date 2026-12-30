import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import type { Shared } from "@loadbeam/engine/scenarios/share.ts";
import { useEffect, useRef, useState } from "react";
import { CopyButton, dayOf, download } from "./ExportStack.tsx";
import { readVersion } from "./version.ts";

const FILE_NAME = "stack.yaml";
/** Every failure a file can hold: all but Custom. */
const IDS = FAILURES.map(({ id }) => id);

/** A command or a workflow step, with a button that copies it. */
function Snippet({ text, label }: { text: string; label: string }) {
  const code = useRef<HTMLElement>(null);
  return (
    <div className="snippet">
      <pre>
        <code ref={code}>{text}</code>
      </pre>
      <CopyButton
        text={text}
        label={label}
        select={() => {
          const range = document.createRange();
          if (!code.current) return;
          range.selectNodeContents(code.current);
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(range);
        }}
      />
    </div>
  );
}

interface Props {
  shared: Shared;
  onBack: () => void;
}

export function ExportCi({ shared, onBack }: Props) {
  const [file, setFile] = useState<string | null>(null);
  const code = useRef<HTMLPreElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  // Custom cannot be run from a file, so it is left out of what was tested.
  const tested = shared.tests.filter((id) => IDS.includes(id));
  const version = readVersion();
  useEffect(() => {
    let current = true;
    const kept = shared.tests.filter((id) => IDS.includes(id));
    const failures = kept.length > 0 ? kept : [...IDS];
    // Only people who export need the YAML writer, so it loads on first use.
    import("../../../packages/cli/src/stacks.ts").then(({ writeStacks }) => {
      if (!current) return;
      setFile(
        writeStacks(
          {
            stack: shared.proposed,
            load: shared.load,
            goal: shared.goal,
            failures,
            counts: shared.counts,
          },
          { version, day: dayOf(new Date()) },
        ),
      );
    });
    return () => {
      current = false;
    };
  }, [shared, version]);

  const pinned = /^\d+\.\d+\.\d+$/.test(version) ? version : "0.7.0";
  const lines = file ? file.split("\n").length - 1 : 0;
  const size = file
    ? `${(new TextEncoder().encode(file).length / 1024).toFixed(1)} KB`
    : "";

  return (
    <div className="export ci">
      <header>
        <div>
          <h2 id="finish-title" ref={heading} tabIndex={-1}>
            Export for CI
          </h2>
          <p className="quiet">
            Proposed, your goal and the failures you tested, as a {FILE_NAME}{" "}
            for the loadbeam command. Change any value in it and run it again.
          </p>
        </div>
      </header>

      {file === null && <p role="status">Writing the file…</p>}

      {file && (
        <div className="split">
          <section
            className="about"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: It scrolls on its own, so keyboards must reach it.
            tabIndex={0}
            aria-label="How to run the file"
          >
            <section>
              <h3>Run it</h3>
              <p>
                Anywhere Node.js 22.13 or newer runs. It prints the events log,
                and exits with an error when the stack misses your goal.
              </p>
              <Snippet
                // run reads stack.yaml unless -f names another file.
                text="npx loadbeam run"
                label="Copy the command"
              />
              <p>
                Add <code>--json</code> for scripts and agents.
              </p>
            </section>
            <section>
              <h3>Block a pull request</h3>
              <p>Commit the file, then add a step to your workflow:</p>
              <Snippet
                text={`- uses: Loadbeam/sim.LoadBeam@v${pinned}\n  with:\n    stack: ${FILE_NAME}`}
                label="Copy the workflow step"
              />
              <p>
                The check fails until the stack meets the goal in every failure
                in the file, and adds the results to the job summary.
              </p>
            </section>
            <section>
              <h3>Change it by hand</h3>
              <p>
                Each setting says what it is and what it may be. Every value is
                checked as strictly as a share link, and a mistake names the
                field and what it must be.
              </p>
            </section>
            {tested.length < shared.tests.length && (
              <p className="note">
                Custom cannot run from a file, so it is left out.
              </p>
            )}
          </section>

          <div className="code">
            <div className="file">
              <span>{FILE_NAME}</span>
              <span className="quiet">
                {lines} lines, {size}
              </span>
            </div>
            <section className="scroll" aria-label={`The ${FILE_NAME} file`}>
              <CopyButton
                text={file}
                select={() => {
                  const range = document.createRange();
                  if (!code.current) return;
                  range.selectNodeContents(code.current);
                  getSelection()?.removeAllRanges();
                  getSelection()?.addRange(range);
                }}
              />
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling box must be reachable by keyboard to scroll. */}
              <pre tabIndex={0} ref={code}>
                {file.split("\n").map((text, i, all) => {
                  const end = i < all.length - 1 ? "\n" : "";
                  const at = text.indexOf("#");
                  // Comments in the quiet colour, as in the Terraform export.
                  return at === -1 ? (
                    `${text}${end}`
                  ) : (
                    <span key={i}>
                      {text.slice(0, at)}
                      <span className="c">{text.slice(at)}</span>
                      {end}
                    </span>
                  );
                })}
              </pre>
            </section>
          </div>
        </div>
      )}

      <div className="actions">
        <button
          type="button"
          className="run"
          disabled={!file}
          onClick={() => file && download(file, FILE_NAME)}
        >
          Download {FILE_NAME}
        </button>
        <button type="button" className="link" onClick={onBack}>
          Back to Finish
        </button>
        <span className="quiet checked">
          The same engine as this page, so the same results.
        </span>
      </div>
    </div>
  );
}
