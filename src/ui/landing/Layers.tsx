// Each drawing is one stretch of the same ribbon. Its full width is every
// request, and red is the share that fails, as everywhere else on the site.
const LAYERS = [
  {
    name: "Load balancing",
    status: "v0.1, building now",
    text: "A region dies and its traffic moves to the healthy one. The load balancer did its job.",
    healthy: "M0 0H100V100H0Z",
    failing: "",
  },
  {
    name: "Compute",
    status: "v0.2, next",
    text: "Twice the traffic lands on one region. Kubernetes or EC2 needs minutes to add capacity, and requests start to queue.",
    healthy: "M0 0H100C100 50 64 50 64 100H0Z",
    failing: "M100 0C100 50 64 50 64 100H100Z",
  },
  {
    name: "Storage",
    status: "v0.3, after that",
    text: "The new servers all open connections to the same database. It runs out, and that is your real bottleneck.",
    healthy: "M0 0H64C64 50 22 50 22 100H0Z",
    failing: "M64 0C64 50 22 50 22 100H100V0Z",
  },
] as const;

export function Layers() {
  return (
    <section className="band" aria-labelledby="layers-title">
      <div className="layers-copy">
        <h2 id="layers-title">An outage moves through your whole stack</h2>
        <p>
          Surviving the first failure is only half of it. The traffic you saved
          has to land somewhere, and the next layer may not be ready. Loadbeam
          will follow it all the way down and show you where it gets stuck.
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
