import type { ReportInput } from "@loadbeam/cockpit/report/report.ts";
import { useEffect, useRef, useState } from "react";

/** A blank page of our own whose policy lets the report's own styles and fonts in. */
const FRAME = "/app/report/";

/** Two digits each, in the reader's own time zone. */
function fileName(date: Date): string {
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  const day = parts.map((part) => String(part).padStart(2, "0")).join("-");
  return `loadbeam-report-${day}.html`;
}

function save(page: string, date: Date): void {
  const url = URL.createObjectURL(new Blob([page], { type: "text/html" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName(date);
  anchor.click();
  // The browser reads it after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

interface Props {
  input: ReportInput;
  onBack: () => void;
}

/** The report as it downloads, inside Finish, with the button that saves it. */
export function ReportView({ input, onBack }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState<string | Error | null>(null);
  const [blank, setBlank] = useState(false);
  const [said, setSaid] = useState("");
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    let live = true;
    // The report brings its own fonts, so it loads only when somebody wants one.
    import("@loadbeam/cockpit/report/report.ts").then(
      ({ buildReport }) => live && setPage(buildReport(input)),
      () => live && setPage(new Error("The report could not be made.")),
    );
    return () => {
      live = false;
    };
  }, [input]);
  useEffect(() => {
    const document = frame.current?.contentDocument;
    if (!blank || typeof page !== "string" || !document) return;
    // Its links would otherwise open inside the frame, where pages refuse it.
    document.open();
    document.write(page.replace("<head>", '<head><base target="_blank">'));
    document.close();
    // Escape leaves Finish from inside the report too, as it does elsewhere.
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") frame.current?.closest("dialog")?.close();
    });
  }, [blank, page]);

  return (
    <div className="export viewer">
      <header>
        <h2 id="finish-title" ref={heading} tabIndex={-1}>
          Report
        </h2>
        <p className="quiet">
          This run on one page. Download it to keep, send or open offline.
        </p>
      </header>
      {page instanceof Error ? (
        <p role="alert">{page.message} Go back and try again.</p>
      ) : (
        <iframe
          ref={frame}
          title="Report"
          src={FRAME}
          // The policy already refuses scripts; this keeps them out if it changes.
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          data-tour="report"
          // Only the first load is the blank page; writing loads it again.
          onLoad={() => setBlank(true)}
        />
      )}
      <div className="actions">
        <button
          type="button"
          className="run"
          data-tour="download"
          disabled={typeof page !== "string"}
          onClick={() => {
            if (typeof page !== "string") return;
            save(page, input.date);
            setSaid("Report downloaded.");
          }}
        >
          Download report
        </button>
        <button type="button" className="link" onClick={onBack}>
          Back to Finish
        </button>
        <span className="quiet">
          One HTML file that opens offline, with nothing from outside.
        </span>
      </div>
      <p role="status">{said}</p>
    </div>
  );
}
