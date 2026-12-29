import { differences } from "@loadbeam/cockpit/differences.ts";
import type { ReportInput } from "@loadbeam/cockpit/report/report.ts";
import { dollars } from "@loadbeam/cockpit/words.ts";
import type { Bill } from "@loadbeam/engine/cost/bill.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import { labelOf, listed, OWN } from "@loadbeam/engine/scenarios/own.ts";
import { encodeLink, type Shared } from "@loadbeam/engine/scenarios/share.ts";
import { TERRAFORM_ON_DARK, TERRAFORM_ON_LIGHT } from "@loadbeam/ui/brands.ts";
import { useEffect, useRef, useState } from "react";
import { ExportCi } from "./ExportCi.tsx";
import { ExportStack } from "./ExportStack.tsx";
import { ReportView } from "./ReportView.tsx";
import type { Results, Side } from "./use-results.ts";
import { readVersion } from "./version.ts";

/** The summary, or the window one of its buttons opened in its place. */
export type FinishView = "summary" | "export" | "ci" | "report";

interface Props {
  shared: Shared;
  results: Results;
  verdicts: Record<Side, Record<string, Verdict>>;
  bills: Record<Side, Bill>;
  onClose: () => void;
  /** The tour shows a finished sample here, at the view it is explaining. */
  sample?: FinishView;
}

const linkTo = (shared: Shared) =>
  `${window.location.origin}/app/${encodeLink(shared)}`;

export function Finish({
  shared,
  results,
  verdicts,
  bills,
  onClose,
  sample,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [said, setSaid] = useState("");
  const [chosen, setChosen] = useState<FinishView>("summary");
  const view = sample ?? chosen;
  // Back from a window, keyboard focus returns to the button that opened it.
  const opener = useRef<
    Record<"export" | "ci" | "report", HTMLButtonElement | null>
  >({
    export: null,
    ci: null,
    report: null,
  });
  const [returning, setReturning] = useState<"export" | "ci" | "report" | null>(
    null,
  );
  useEffect(() => {
    if (view === "summary" && returning) {
      opener.current[returning]?.focus();
      setReturning(null);
    }
  }, [view, returning]);
  // The sample sits behind the tour, which keeps the keyboard to itself.
  useEffect(() => {
    if (sample) dialog.current?.show();
    else dialog.current?.showModal();
  }, [sample]);
  const back = (from: "export" | "ci" | "report") => () => {
    setChosen("summary");
    setReturning(from);
  };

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
  // Made once a visit to the report, so it is not rebuilt while it shows.
  const report = useRef<ReportInput | null>(null);
  if (view !== "report") report.current = null;
  else
    report.current ??= {
      shared,
      results,
      verdicts,
      bills,
      link,
      date: new Date(),
      version: readVersion(),
    };

  return (
    <dialog
      ref={dialog}
      className={[
        "finish",
        view === "summary" ? "" : "wide",
        sample ? "sample" : "",
      ].join(" ")}
      aria-labelledby="finish-title"
      data-tour="finish"
      onClose={onClose}
    >
      {view === "export" ? (
        <ExportStack shared={shared} onBack={back("export")} />
      ) : view === "ci" ? (
        <ExportCi shared={shared} onBack={back("ci")} />
      ) : view === "report" ? (
        <ReportView
          input={report.current as ReportInput}
          onBack={back("report")}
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
              ref={(button) => {
                opener.current.report = button;
              }}
              type="button"
              className="run"
              data-tour="view-report"
              onClick={() => setChosen("report")}
            >
              View report
            </button>
            <button
              ref={(button) => {
                opener.current.export = button;
              }}
              type="button"
              className="export-stack"
              onClick={() => setChosen("export")}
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
              ref={(button) => {
                opener.current.ci = button;
              }}
              type="button"
              className="export-ci"
              onClick={() => setChosen("ci")}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.5 2.5h13v11h-13z M4 6l2.5 2L4 10 M8 10h4" />
              </svg>
              Export for CI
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
