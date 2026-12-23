import { useEffect, useRef, useState } from "react";
import type { Bill } from "../../cost/bill.ts";
import type { Verdict } from "../../engine/goal.ts";
import { labelOf, listed, OWN } from "../../scenarios/own.ts";
import { encodeLink, type Shared } from "../../scenarios/share.ts";
import { TERRAFORM_ON_DARK, TERRAFORM_ON_LIGHT } from "../landing/brands.ts";
import type { ReportInput } from "../report/report.ts";
import { readVersion } from "../version.ts";
import { differences } from "./differences.ts";
import { ExportStack } from "./ExportStack.tsx";
import type { Results, Side } from "./use-results.ts";
import { dollars } from "./words.ts";

interface Props {
  shared: Shared;
  results: Results;
  verdicts: Record<Side, Record<string, Verdict>>;
  bills: Record<Side, Bill>;
  onClose: () => void;
}

const linkTo = (shared: Shared) =>
  `${window.location.origin}/app/${encodeLink(shared)}`;

/** Two digits each, in the reader's own time zone. */
function fileName(date: Date): string {
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  const day = parts.map((part) => String(part).padStart(2, "0")).join("-");
  return `loadbeam-report-${day}.html`;
}

async function download(input: ReportInput): Promise<void> {
  // The report brings its own fonts, so it loads only when somebody wants one.
  const { buildReport } = await import("../report/report.ts");
  const page = new Blob([buildReport(input)], { type: "text/html" });
  const url = URL.createObjectURL(page);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName(input.date);
  anchor.click();
  // The browser reads it after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function Finish({ shared, results, verdicts, bills, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [said, setSaid] = useState("");
  const [exporting, setExporting] = useState(false);
  // Back from the export, keyboard focus returns to the button that opened it.
  const exportButton = useRef<HTMLButtonElement>(null);
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (!exporting && returning) {
      exportButton.current?.focus();
      setReturning(false);
    }
  }, [exporting, returning]);
  useEffect(() => dialog.current?.showModal(), []);

  const link = linkTo(shared);
  const named = (id: string) => labelOf(id, shared.counts);
  const changes = differences(shared);
  const tested = listed(shared.own).filter((id) => shared.tests.includes(id));
  const missed = tested.filter((id) => !verdicts.proposed[id]?.met);
  // Custom with nothing broken was never something to test.
  const untested = listed(shared.own).filter(
    (id) => !tested.includes(id) && (id !== OWN || shared.own !== null),
  );
  const more = Math.round(bills.proposed.total - bills.today.total);

  return (
    <dialog
      ref={dialog}
      className={exporting ? "finish wide" : "finish"}
      aria-labelledby="finish-title"
      onClose={onClose}
    >
      {exporting ? (
        <ExportStack
          shared={shared}
          link={link}
          onBack={() => {
            setExporting(false);
            setReturning(true);
          }}
        />
      ) : (
        <>
          <h2 id="finish-title">Finish this run</h2>
          <p>
            Proposed meets the goal in {tested.length - missed.length} of{" "}
            {tested.length} {tested.length === 1 ? "failure" : "failures"}{" "}
            tested. It costs {dollars(bills.proposed.total)} a month
            {more === 0
              ? ", the same as Current."
              : `, ${dollars(Math.abs(more))} ${more > 0 ? "more" : "less"} than Current at ${dollars(bills.today.total)}.`}
          </p>
          <h3>What to change</h3>
          {changes.length === 0 ? (
            <p>Nothing. Both stacks are the same.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Current</th>
                  <th scope="col">Proposed</th>
                </tr>
              </thead>
              <tbody>
                {changes.map(({ label, today, proposed }) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>{today}</td>
                    <td>{proposed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>What still misses the goal</h3>
          <p>
            {missed.length === 0
              ? "Nothing."
              : `${missed.map(named).join(", ")}.`}
          </p>
          {untested.length > 0 && (
            <>
              <h3>Not tested</h3>
              <p>{untested.map(named).join(", ")}.</p>
            </>
          )}
          <label className="share">
            Link to this run
            <input
              readOnly
              value={link}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <div className="actions">
            <button
              type="button"
              className="run"
              onClick={() => {
                setSaid("Preparing the report…");
                download({
                  shared,
                  results,
                  verdicts,
                  bills,
                  link,
                  date: new Date(),
                  version: readVersion(),
                }).then(
                  () => setSaid("Report downloaded."),
                  () => setSaid("The report could not be made. Try again."),
                );
              }}
            >
              Download report
            </button>
            <button
              ref={exportButton}
              type="button"
              className="export-stack"
              onClick={() => setExporting(true)}
            >
              <img
                className="mark-light"
                src={TERRAFORM_ON_LIGHT}
                alt=""
                width={14}
                height={20}
              />
              <img
                className="mark-dark"
                src={TERRAFORM_ON_DARK}
                alt=""
                width={14}
                height={20}
              />
              Export stack
            </button>
            <button
              type="button"
              className="second"
              onClick={() => {
                navigator.clipboard.writeText(link).then(
                  () => setSaid("Link copied."),
                  () => setSaid("Copy the link from the box above."),
                );
              }}
            >
              Copy link
            </button>
            <button
              type="button"
              className="link"
              onClick={() => dialog.current?.close()}
            >
              Keep tuning
            </button>
          </div>
          <p role="status">{said}</p>
        </>
      )}
    </dialog>
  );
}
