// Each drawing is one stretch of the same ribbon. Its full width is every
// request, and red is the share that fails, as everywhere else on the site.
const LAYERS = [
  {
    name: "Network",
    status: "v0.1, building now",
    text: "A region dies and traffic fails over to the healthy one. This layer did its job.",
    healthy: "M0 0H100V100H0Z",
    failing: "",
  },
  {
    name: "Compute",
    status: "v0.2, next",
    text: "One region now takes every request. Autoscaling needs minutes to add pods or instances, so requests queue and time out.",
    healthy: "M0 0H100C100 50 64 50 64 100H0Z",
    failing: "M100 0C100 50 64 50 64 100H100Z",
  },
  {
    name: "Storage",
    status: "v0.3, after that",
    text: "Every new pod opens its own connection pool to the same database. It hits max_connections, and that is your bottleneck.",
    healthy: "M0 0H64C64 50 22 50 22 100H0Z",
    failing: "M64 0C64 50 22 50 22 100H100V0Z",
  },
] as const;

export function Layers() {
  return (
    <section className="band" aria-labelledby="layers-title">
      <div className="layers-copy">
        <h2 id="layers-title">Failures cascade down the stack</h2>
        <p>
          Failover is only half the job. The surviving region takes the full
          load, and the next layer may not scale in time. Loadbeam will trace
          the request path and show you which layer saturates first.
        </p>
      </div>
      <ol className="layers">
        {LAYERS.map(({ name, status, text, healthy, failing }) => (
          <li key={name}>
            <div className="layer-art">
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path className="healthy" d={healthy} />
                <path className="failing" d={failing} />
              </svg>
            </div>
            <div className="layer-text">
              <h3>{name}</h3>
              <p className="layer-status">{status}</p>
              <p className="layer-story">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="layers-note">
        An illustration, not a simulation. Blue is served, red is failing.
      </p>
    </section>
  );
}
