import results from "virtual:landing-results";

const { one, dns, accelerated, faster, checkedOn } = results;
const OPTIONS = [one, dns, accelerated, faster];
const dollars = (amount: number) => `$${amount.toLocaleString("en")}`;
const extra = accelerated.cost - one.cost;
const free = faster.cost === accelerated.cost;

const LONGEST = 240;

export function Cost() {
  return (
    <section className="band cost" aria-labelledby="cost-title">
      <div className="layers-copy">
        <h2 id="cost-title">Price every fix before you ship it</h2>
        <p>
          A second region behind Global Accelerator adds {dollars(extra)} a
          month to this stack. Cutting the health check interval from 30 s to 10
          s then takes recovery from {accelerated.recovery} s to{" "}
          {faster.recovery} s{free && ", and costs nothing"}. Loadbeam puts the
          AWS bill next to the outage, so you can see which fix is worth paying
          for.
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
                {recovery === null ? "Does not recover" : `${recovery} s`}
              </td>
              <td className="price">{dollars(cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="layers-note">
        From the simulator, at AWS on-demand list prices for us-east-1 and
        us-west-2 from {checkedOn}: 1,000 requests/s with a peak of 1.3 times
        that, 5 KB responses, m7g.large targets. Not counted: storage, NAT,
        cross-zone traffic, public IPv4 and discounts.
      </p>
    </section>
  );
}
