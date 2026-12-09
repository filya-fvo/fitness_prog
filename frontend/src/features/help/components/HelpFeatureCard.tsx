import { Link } from "react-router-dom";

type Feature = "support" | "faq" | "nutrition";
type Props = { to: string; title: string; description: string; action: string; feature: Feature };

const tone: Record<Feature, string> = {
  support: "from-[#252063] via-[#2c348c] to-[#0b1b3d]",
  faq: "from-[#311e69] via-[#342b88] to-[#0b1b3d]",
  nutrition: "from-[#352065] via-[#342e76] to-[#101e3b]",
};

function Illustration({ feature }: { feature: Feature }) {
  if (feature === "nutrition") {
    return <img src="/recipe-photos/chicken-buckwheat.webp" alt="" width={508} height={508}
      className="help-feature-photo" />;
  }
  return (
    <svg data-help-illustration={feature} viewBox="0 0 128 128" aria-hidden="true" className="h-28 w-28 drop-shadow-[0_14px_12px_rgba(0,0,0,.35)]">
      {feature === "support" ? <>
        <path d="M20 24h84a17 17 0 0 1 17 17v48a17 17 0 0 1-17 17H58l-25 17v-17H20A17 17 0 0 1 3 89V41a17 17 0 0 1 17-17Z" fill="#8674e7" stroke="#cabaff" strokeWidth="3" />
        <circle cx="37" cy="65" r="7" fill="#ded7ff" /><circle cx="63" cy="65" r="7" fill="#ded7ff" /><circle cx="89" cy="65" r="7" fill="#ded7ff" />
      </> : null}
      {feature === "faq" ? <>
        <rect x="28" y="10" width="80" height="108" rx="13" fill="#8267df" stroke="#d0baff" strokeWidth="3" />
        <path d="M42 11v106" stroke="#4936aa" strokeWidth="6" />
        <rect x="52" y="36" width="44" height="8" rx="4" fill="#e8deff" /><rect x="52" y="57" width="36" height="7" rx="3" fill="#cbbcff" /><rect x="52" y="75" width="43" height="7" rx="3" fill="#cbbcff" />
        <circle cx="88" cy="99" r="14" fill="#4734a9" stroke="#d0baff" strokeWidth="2" />
        <path d="M84 95a4 4 0 1 1 6 3c-2 1-2 2-2 3m0 4h.1" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
      </> : null}
    </svg>
  );
}

export function HelpFeatureCard({ to, title, description, action, feature }: Props) {
  return (
    <Link to={to} data-help-feature={feature} className={`group relative flex min-h-[186px] w-full min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-r ${tone[feature]} p-4 text-white shadow-[0_14px_30px_rgba(1,9,29,.25)] active:scale-[.99]`}>
      <span className="help-feature-glow pointer-events-none absolute inset-0" aria-hidden="true" />
      <span className="help-feature-copy relative z-10 flex min-w-0 flex-1 flex-col items-start">
        <span className="text-lg font-bold leading-tight">{title}</span>
        <span className="mt-2 max-w-[18rem] text-xs leading-relaxed text-sky-100/85">{description}</span>
        <span className="help-feature-action app-button app-gradient-action mt-auto text-xs">{action}<span className="text-base group-hover:translate-x-0.5" aria-hidden="true">→</span></span>
      </span>
      <span className="help-feature-art relative -mr-4 -mb-4 mt-auto w-28 shrink-0"><Illustration feature={feature} /></span>
    </Link>
  );
}
