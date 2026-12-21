import { useEffect, useRef, useState } from "react";

// One band for each release, in the order they ship. Every column repeats the
// bands below its own, so the stack grows from left to right, or down on phones.
const RELEASES = [
  {
    version: "v0.1",
    status: "Open to try",
    name: "Network",
    band: "Network",
    question: "A region dies. How long until everyone is served again?",
    adds: "Route 53, Global Accelerator, ALB, NLB, certificates, EC2 auto scaling and monthly cost",
  },
  {
    version: "v0.2",
    status: "Next",
    name: "Compute",
    band: "Compute",
    question: "One region takes all the traffic. Does it scale in time?",
    adds: "EC2, ECS, EKS, Fargate and Lambda: more scaling, startup time and queues",
  },
  {
    version: "v0.3",
    status: "",
    name: "Storage",
    band: "Storage",
    question:
      "Every new pod opens connections. When does the database give up?",
    adds: "RDS, Aurora, DynamoDB and ElastiCache: connection limits, replicas and failover",
  },
  {
    version: "v0.4",
    status: "",
    name: "Edge and appliances",
    band: "Edge",
    question: "The active firewall dies. Do open connections survive?",
    adds: "CloudFront, AWS WAF, firewalls, load balancer appliances and links to your data centre",
  },
  {
    version: "v0.5",
    status: "",
    name: "The worst days",
    band: "Attacks",
    question: "A DDoS and a retry storm hit mid-failover. What breaks first?",
    adds: "Attack traffic, retry storms, security groups and several failures at once",
  },
  {
    version: "v0.6",
    status: "",
    name: "Multi-cloud",
    band: "Other clouds",
    question: "Would the same outage be shorter on another provider?",
    adds: "Network, compute and storage on other clouds, then stacks that span two",
  },
] as const;

export function Roadmap() {
  const road = useRef<HTMLOListElement>(null);
  const [shown, setShown] = useState(false);
  // The layers stack up once, when the roadmap comes into view.
  useEffect(() => {
    const element = road.current;
    if (!element) return;
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setShown(true);
        watch.disconnect();
      },
      { threshold: 0.3 },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return (
    <section className="band roadmap" aria-labelledby="road-title">
      <div className="layers-copy">
        <h2 id="road-title">Our roadmap</h2>
        <p>
          Each release adds a layer to the same outage, until one failure runs
          through your whole stack.
        </p>
      </div>
      <ol ref={road} className={shown ? "road shown" : "road"}>
        {RELEASES.map((release, index) => (
          <li key={release.version}>
            <div className="stack" aria-hidden="true">
              {RELEASES.slice(0, index + 1).map(({ version, band }, layer) => (
                <i key={version}>{layer === index && <b>{band}</b>}</i>
              ))}
            </div>
            <div className="release">
              <p className="version">
                {release.version}
                {release.status && <span>{release.status}</span>}
              </p>
              <h3>{release.name}</h3>
              <p className="question">{release.question}</p>
              <p className="adds">{release.adds}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
