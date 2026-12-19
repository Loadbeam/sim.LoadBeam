const REPOSITORY = "https://github.com/mrkandoth/sim.LoadBeam";

export function App({ version }: { version: string }) {
  return (
    <>
      <main>
        <h1>Loadbeam Simulator</h1>
        <p>
          Break your load balancer configuration before production does. Pick a
          topology, a load balancer and a failure, then see who gets errors, for
          how long, and which setting caused it.
        </p>
        <p>
          The simulator is still being built. Until it opens, you can{" "}
          <a href={`${REPOSITORY}/blob/main/SPEC.md`}>read the specification</a>
          .
        </p>
      </main>
      <footer>
        Version {version}. <a href={REPOSITORY}>Source code</a>
      </footer>
    </>
  );
}
