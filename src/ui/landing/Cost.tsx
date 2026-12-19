// Produced by the prototype's model: 1,000 requests/s of 5 KB responses on
// m7g.large targets, losing the main region. Prices are AWS list prices for
// us-east-1, checked 2026-12-19. SPEC.md section 3.4 says what they count.
const OPTIONS = [
  { name: "One region", recovery: null, cost: 1713 },
  {
    name: "Second region, Route 53 failover",
    recovery: 147,
    cost: 2447,
  },
  { name: "Second region, Global Accelerator", recovery: 63, cost: 2650 },
  { name: "Same, with 10 s health checks", recovery: 27, cost: 2650 },
] as const;

const LONGEST = 240;

export function Cost() {
  return (
    <section className="band cost" aria-labelledby="cost-title">
      <div className="layers-copy">
        <h2 id="cost-title">Price every fix before you ship it</h2>
        <p>
          A second region behind Global Accelerator adds $937 a month to this
          stack. Cutting the health check interval from 30 s to 10 s then takes
          recovery from 63 s to 27 s, and costs nothing. Loadbeam puts the AWS
          bill next to the outage, so you can see which fix is worth paying for.
        </p>
      </div>
      <table className="options">
        <thead>
          <tr>
            <th scope="col">Stack</th>
            <th scope="col">Outage when the main region dies</th>
            <th scope="col">Cost a month</th>
          </tr>
        </thead>
        <tbody>
          {OPTIONS.map(({ name, recovery, cost }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>
                <svg
                  viewBox={`0 0 ${LONGEST} 10`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect
                    className="failing"
                    width={recovery ?? LONGEST}
                    height="10"
                  />
                </svg>
                {recovery === null ? "Never recovers" : `${recovery} s`}
              </td>
              <td className="price">${cost.toLocaleString("en")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="layers-note">
        From the prototype&rsquo;s simplified model, at AWS on-demand list
        prices for us-east-1: 1,000 requests/s, 5 KB responses, m7g.large
        targets. Not counted: storage, NAT, cross-zone traffic, public IPv4 and
        discounts.
      </p>
    </section>
  );
}
