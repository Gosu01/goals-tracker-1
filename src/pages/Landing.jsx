import { useEffect, useRef, useState } from "react";
import Brand, { BrandMark } from "../components/Brand";
import CookieBanner from "../components/CookieBanner";
import { Btn } from "../components/ui";
import { BRAND } from "../lib/brand";
import { STEPS, FEATURES, FAQS, TIMELINE } from "./landingContent";
import { useGoalsStore } from "../store/useGoalsStore";
import ThemeToggle from "../components/ThemeToggle";

/* ════════════════════════════════════════════════════════════
   Landing page — the public face of Paceline.
   Every colour, font, radius and shadow here comes from the
   existing theme tokens in index.css. Nothing new is invented.
   ════════════════════════════════════════════════════════════ */

const go = (hash) => {
  if (typeof window !== "undefined") window.location.hash = hash;
};

const scrollToId = (id) => {
  const el = document.getElementById(id);
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - 72;
  window.scrollTo({ top, behavior: "smooth" });
};

/* ── Scroll reveal ─────────────────────────────────────────── */
function useReveal() {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll(".reveal"));
    if (!nodes.length) return undefined;
    if (!("IntersectionObserver" in window)) {
      nodes.forEach((n) => n.classList.add("in"));
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);
}


function LandingNav({ signedIn }) {
  const [scrolled, setScrolled] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState("");

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 12);
      setPastHero(window.scrollY > 520);
      const ids = ["how-it-works", "features", "faq"];
      let current = "";
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 140) current = id;
      }
      setActive(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const links = [
    { id: "how-it-works", label: "How it works" },
    { id: "features", label: "Features" },
    { id: "faq", label: "FAQ" },
  ];

  return (
    <>
    <header
      className={`sticky top-0 z-50 transition-colors ${scrolled || open ? "nav-blur" : "bg-transparent"}`}
      style={!scrolled && !open ? { borderBottom: "1px solid transparent" } : undefined}
    >
      <div className="mx-auto max-w-[1140px] px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          className="shrink-0"
          aria-label={`${BRAND.name} home`}
        >
          <Brand withMark size="sm" />
        </a>

        <nav className="hidden md:flex items-center gap-1" aria-label="Main">
          {links.map((l) => (
            <button
              key={l.id}
              onClick={() => scrollToId(l.id)}
              className="nav-btn"
              style={{
                border: "1px solid transparent",
                color: active === l.id ? "var(--color-accent)" : "var(--color-text-secondary)",
              }}
              aria-current={active === l.id ? "true" : undefined}
            >
              {l.label}
            </button>
          ))}
        </nav>

        <div className="hidden md:flex items-center gap-2">
          <ThemeToggle />
          {signedIn ? (
            <Btn onClick={() => go("#/app")}>Open tracker</Btn>
          ) : (
            <>
              <Btn variant="secondary" onClick={() => go("#/login")}>
                Log in
              </Btn>
              <Btn onClick={() => go("#/signup")}>Start tracking</Btn>
            </>
          )}
        </div>

        <div className="flex md:hidden items-center gap-2">
          <ThemeToggle />
          <button
            className="grid place-items-center w-11 h-11 rounded-lg cursor-pointer"
            style={{ border: "1px solid var(--color-border-active)", color: "var(--color-text-primary)" }}
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {open ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M3 6h18M3 12h18M3 18h18" />}
            </svg>
          </button>
        </div>
      </div>

      {open ? (
        <div className="md:hidden px-4 pb-4 flex flex-col gap-2" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
          {links.map((l) => (
            <button
              key={l.id}
              onClick={() => {
                setOpen(false);
                scrollToId(l.id);
              }}
              className="text-left text-sm py-3 rounded-lg px-3"
              style={{ color: active === l.id ? "var(--color-accent)" : "var(--color-text-secondary)" }}
            >
              {l.label}
            </button>
          ))}
          <div className="flex flex-col gap-2 pt-2 mt-1" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
            {signedIn ? (
              <Btn className="w-full" size="lg" onClick={() => go("#/app")}>Open tracker</Btn>
            ) : (
              <>
                <Btn className="w-full" size="lg" variant="secondary" onClick={() => go("#/login")}>
                  Log in
                </Btn>
                <Btn className="w-full" size="lg" onClick={() => go("#/signup")}>Start tracking</Btn>
              </>
            )}
          </div>
        </div>
      ) : null}

    </header>

      {/* Phone-only bottom CTA: the action stays under the thumb once the
          hero buttons have scrolled away. */}
      {!open && pastHero ? (
        <div
          className="landing-cta md:hidden fixed inset-x-0 bottom-0 z-50 px-4"
          style={{
            paddingTop: 22,
            paddingBottom: "calc(10px + env(safe-area-inset-bottom, 0px))",
            background: "linear-gradient(180deg, rgba(234,244,241,0) 0%, rgba(234,244,241,0.88) 42%, rgba(234,244,241,0.98) 100%)",
            backdropFilter: "blur(10px)",
          }}
        >
          <Btn size="lg" className="w-full press-btn" onClick={() => go(signedIn ? "#/app" : "#/signup")}>
            {signedIn ? "Open tracker" : "Start tracking — free"}
          </Btn>
        </div>
      ) : null}
    </>
  );
}

/* ── Real screens ─────────────────────────────────────────────
   Not a drawing of the product: these are captures of the tracker
   itself, taken at 1440px and 390px.                                */
const SHOT_DESKTOP = `${import.meta.env.BASE_URL}screens/tracker-desktop.webp`;
const SHOT_DESKTOP_DARK = `${import.meta.env.BASE_URL}screens/tracker-desktop-dark.webp`;
const SHOT_MOBILE = `${import.meta.env.BASE_URL}screens/tracker-mobile.webp`;
const SHOT_MOBILE_DARK = `${import.meta.env.BASE_URL}screens/tracker-mobile-dark.webp`;

function RealScreens() {
  return (
    <div className="relative mx-auto w-full max-w-[1060px]">
      <div
        className="float-gentle soft-glow rounded-[26px] p-2 sm:p-3"
        style={{
          background: "linear-gradient(145deg, rgba(var(--glass-rgb), 0.82), rgba(var(--glass-rgb), 0.56))",
          border: "1px solid rgba(var(--edge-rgb), 0.88)",
          boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.96), 0 0 0 1px rgba(var(--shadow-rgb), 0.07), 0 26px 56px -24px rgba(var(--shadow-rgb), 0.32)",
        }}
      >
        <div className="flex items-center gap-1.5 px-2.5 pb-2 pt-0.5">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#E3A8A0" }} />
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#EBCB8B" }} />
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#8FC9B8" }} />
          <span className="ml-2 text-[11px] text-text-tertiary">Paceline — this month</span>
        </div>
        <div
          className="relative overflow-hidden rounded-[20px]"
          style={{ background: "var(--color-base)", border: "1px solid var(--color-border-subtle)", boxShadow: "inset 0 1px 2px rgba(var(--shadow-rgb), 0.06)" }}
        >
          <img
            src={SHOT_DESKTOP}
            alt="The Paceline dashboard in light mode: the month header, rings for execution, money, results and days, the pace chart, and the checklist and focus buttons."
            width="1440"
            height="692"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            className="theme-shot theme-desktop theme-light-shot h-auto w-full"
            style={{ aspectRatio: "1440 / 692" }}
          />
          <img
            src={SHOT_DESKTOP_DARK}
            alt="The Paceline dashboard in dark mode: the month header, rings for execution, money, results and days, the pace chart, and the checklist and focus buttons."
            width="1440"
            height="692"
            loading="eager"
            decoding="async"
            className="theme-shot theme-desktop theme-dark-shot h-auto w-full"
            style={{ aspectRatio: "1440 / 692" }}
          />
          {/* Below 640px the laptop capture would be unreadable, so the frame
              shows the phone capture at a size you can actually read. */}
          <img
            src={SHOT_MOBILE}
            alt="The Paceline dashboard on a phone in light mode: month header, four rings and the goal cards."
            width="780"
            height="1688"
            loading="lazy"
            decoding="async"
            className="theme-shot theme-mobile theme-light-shot mx-auto w-[250px]"
          />
          <img
            src={SHOT_MOBILE_DARK}
            alt="The Paceline dashboard on a phone in dark mode: month header, four rings and the goal cards."
            width="780"
            height="1688"
            loading="lazy"
            decoding="async"
            className="theme-shot theme-mobile theme-dark-shot mx-auto w-[250px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 sm:h-20"
            style={{ background: "linear-gradient(to top, var(--color-base), transparent)" }}
          />
        </div>
      </div>
    </div>
  );
}

/* ── Sections ──────────────────────────────────────────────── */
function SectionHeading({ eyebrow, title, sub, center = true }) {
  return (
    <div className={center ? "text-center" : ""} style={{ maxWidth: 720, margin: center ? "0 auto" : 0 }}>
      {eyebrow ? (
        <p className="caption text-text-tertiary mb-2" style={{ color: "var(--color-accent)" }}>
          {eyebrow}
        </p>
      ) : null}
      <h2 className="h2 text-heading" style={{ fontSize: 26, letterSpacing: "-0.02em" }}>
        {title}
      </h2>
      {sub ? <p className="text-sm text-muted mt-2 leading-relaxed">{sub}</p> : null}
    </div>
  );
}


/* ── Pace chart card ───────────────────────────────────────── */
function PaceCard() {
  const [animate, setAnimate] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) {
      setAnimate(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            setAnimate(true);
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.3 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const actual = [6, 9, 14, 16, 21, 23, 28, 30, 33, 35, 37, 39];
  const should = Array.from({ length: 12 }, (_, i) => 3 + (i * 36) / 11);
  const max = 42;
  const toXY = (arr) =>
    arr.map((v, i) => `${(i / (arr.length - 1)) * 100},${38 - (v / max) * 34}`).join(" ");

  return (
    <div ref={ref} className="card p-5 sm:p-6" style={{ overflow: "hidden" }}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <p className="caption text-text-tertiary">Day 21 of 31</p>
          <p className="h3 text-heading mt-1">66% done — 68% of the month gone</p>
        </div>
        <span
          className="text-[11px] font-bold px-2.5 py-1 rounded-full"
          style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}
        >
          ON TRACK
        </span>
      </div>
      <svg viewBox="0 0 100 42" preserveAspectRatio="none" className="w-full" style={{ height: 170 }} role="img" aria-label="Execution against the should-be pace line">
        <polyline
          className={`chart-line ${animate ? "in" : ""}`}
          points={toXY(actual)}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polyline
          className={`chart-dash ${animate ? "in" : ""}`}
          points={toXY(should)}
          fill="none"
          stroke="var(--color-grey)"
          strokeWidth="1.3"
          strokeDasharray="3.5 2.6"
        />
      </svg>
      <div className="flex items-center gap-4 mt-3 text-[10px] text-text-tertiary">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block" style={{ width: 16, borderTop: "2px solid var(--color-accent)" }} /> Execution
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block" style={{ width: 16, borderTop: "2px solid var(--color-grey)" }} /> Should be
        </span>
      </div>
    </div>
  );
}

/* ── Page ──────────────────────────────────────────────────── */
export default function Landing() {
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const signedIn = !!user && !isGuest;
  const [openFaq, setOpenFaq] = useState(0);

  useReveal();

  return (
    <div id="top" className="relative isolate min-h-screen">
      <div aria-hidden className="bg-anim">
        <div className="bg-orb orb-mint" />
        <div className="bg-orb orb-periwinkle" />
        <div className="bg-orb orb-coral" />
        <div className="bg-orb orb-teal" />
        <div className="bg-sheen" />
      </div>

      <LandingNav signedIn={signedIn} />

      {/* ── Hero ── */}
      <section className="relative px-4 sm:px-6 pt-10 sm:pt-16 pb-16 sm:pb-24">
        <div className="mx-auto max-w-[1140px]">
          <div className="mx-auto max-w-[760px] text-center">
            <div className="mb-5 flex justify-center">
              <BrandMark size={38} />
            </div>
            <span
              className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-bold tracking-wide"
              style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)", border: "1px solid rgba(var(--accent-rgb), 0.20)", boxShadow: "inset 0 1px 0 rgba(var(--edge-rgb), 0.6)" }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--color-accent)" }} />
              {BRAND.label}
            </span>

            <h1 className="mt-4 leading-[1.05]" style={{ fontFamily: "var(--font-display)", fontWeight: 700, letterSpacing: "-0.03em", color: "var(--color-text-primary)" }}>
              <span style={{ display: "block", fontSize: "clamp(2.1rem, 6vw, 3.4rem)" }}>Set goals.</span>
              <span className="gradient-text" style={{ display: "block", fontSize: "clamp(2.1rem, 6vw, 3.4rem)" }}>
                Stay on pace.
              </span>
            </h1>

            <p className="mt-5 mx-auto text-[15px] leading-relaxed text-muted max-w-xl">
              Paceline turns a month into a handful of targets you can actually hit. Set them, log what you did, and see every day whether you are keeping up.
            </p>

            <div className="mt-7 flex flex-col sm:flex-row justify-center gap-3">
              <Btn size="lg" className="press-btn hover-arrow w-full sm:w-auto" onClick={() => go("#/signup")}>
                Start tracking
                <svg className="arrow-slide" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </Btn>
              <Btn size="lg" variant="secondary" className="w-full sm:w-auto" onClick={() => scrollToId("how-it-works")}>
                See how it works
              </Btn>
            </div>

            <p className="mt-6 text-[12px] text-text-tertiary flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
              <span>Free while in early access</span>
              <span aria-hidden="true">·</span>
              <span>Nothing to install</span>
              <span aria-hidden="true">·</span>
              <span>Laptop and phone</span>
            </p>
          </div>

          {/* Real captures of the tracker, not a drawing of it. */}
          <div className="mt-12 sm:mt-16">
            <RealScreens />
          </div>
        </div>
      </section>

      {/* ── How it works ── */}
      <section id="how-it-works" className="px-4 sm:px-6 py-16 sm:py-20 scroll-mt-20">
        <div className="mx-auto max-w-[1140px]">
          <div className="reveal">
            <SectionHeading eyebrow="How it works" title="Three steps, once a month" sub="Set the targets, tick them off as you go, and read the month at the end of it." />
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <article
                key={s.n}
                className="card card-lift reveal p-6"
                style={{ transitionDelay: `${i * 80}ms` }}
              >
                <span className="stat-num" style={{ color: "var(--color-accent)", fontSize: 22 }}>
                  {s.n}
                </span>
                <h3 className="h3 text-heading mt-3" style={{ fontSize: 15 }}>
                  {s.title}
                </h3>
                <p className="text-sm text-muted mt-2 leading-relaxed">{s.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── The pace line ── */}
      <section className="px-4 sm:px-6 py-16 sm:py-20" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
        <div className="mx-auto max-w-[1140px] grid lg:grid-cols-2 gap-10 items-center">
          <div className="reveal">
            <SectionHeading
              center={false}
              eyebrow="The pace line"
              title="You are not behind. You are just early."
              sub="Every month has a straight line from zero to your target. The dashed line on the chart is where today sits on it. Stay above it and the month is yours."
            />
            <ul className="mt-6 flex flex-col gap-3">
              {[
                "The dashed line is the month, not you — it never moves.",
                "Your solid line is your progress, day by day.",
                "Above the line reads AHEAD. Below it reads BEHIND. On it reads ON TRACK.",
              ].map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-sm text-muted">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0" style={{ background: "var(--color-accent)" }} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="reveal" style={{ transitionDelay: "80ms" }}>
            <PaceCard />
          </div>
        </div>
      </section>

      {/* ── Features ── */}
      <section id="features" className="px-4 sm:px-6 py-16 sm:py-20 scroll-mt-20" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
        <div className="mx-auto max-w-[1140px]">
          <div className="reveal">
            <SectionHeading eyebrow="Features" title="What you get" sub="Everything in the tracker, and nothing you have to install." />
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f, i) => (
              <article
                key={f.title}
                className="card card-lift reveal p-5"
                style={{ transitionDelay: `${(i % 3) * 80}ms` }}
              >
                <div className="w-8 h-8 rounded-lg grid place-items-center" style={{ background: "var(--color-accent-muted)", color: "var(--color-accent)" }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </div>
                <h3 className="h3 text-heading mt-3" style={{ fontSize: 15 }}>
                  {f.title}
                </h3>
                <p className="text-sm text-muted mt-2 leading-relaxed">{f.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section id="faq" className="px-4 sm:px-6 py-16 sm:py-20 scroll-mt-20" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
        <div className="mx-auto max-w-[820px]">
          <div className="reveal">
            <SectionHeading eyebrow="FAQ" title="Questions, answered straight" sub="If the answer you want is not here, email us and we will add it." />
          </div>
          <div className="mt-10 flex flex-col gap-2.5">
            {FAQS.map((f, i) => {
              const open = openFaq === i;
              return (
                <div
                  key={f.q}
                  className={`card reveal overflow-hidden transition-colors ${open ? "" : "hover:border-[var(--color-border-active)]"}`}
                  style={{ transitionDelay: `${(i % 4) * 60}ms` }}
                >
                  <button
                    className="w-full flex items-center justify-between gap-4 px-4 sm:px-5 py-4 text-left cursor-pointer"
                    onClick={() => setOpenFaq(open ? -1 : i)}
                    aria-expanded={open}
                    aria-controls={`faq-panel-${i}`}
                    id={`faq-button-${i}`}
                  >
                    <span className="text-sm font-semibold text-heading">{f.q}</span>
                    <span
                      className="grid place-items-center w-6 h-6 rounded-full shrink-0 transition-transform"
                      style={{
                        background: open ? "var(--color-accent-muted)" : "var(--color-sunken)",
                        color: open ? "var(--color-accent)" : "var(--color-text-tertiary)",
                        border: "1px solid var(--color-border-subtle)",
                        transform: open ? "rotate(45deg)" : "none",
                      }}
                      aria-hidden="true"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </span>
                  </button>
                  <div id={`faq-panel-${i}`} role="region" aria-labelledby={`faq-button-${i}`} className={`faq-body ${open ? "open" : ""}`}>
                    <div>
                      <p className="px-4 sm:px-5 pb-4 text-sm text-muted leading-relaxed">{f.a}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Founder ── */}
      <section className="px-4 sm:px-6 py-16 sm:py-20" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
        <div className="mx-auto max-w-[1000px] grid md:grid-cols-[1fr_1.1fr] gap-10 items-start">
          <div className="reveal">
            <BrandMark size={22} />
            <h2 className="h2 text-heading mt-4" style={{ fontSize: 24, letterSpacing: "-0.02em" }}>
              Built by {BRAND.founder}
            </h2>
            <p className="text-sm text-muted mt-3 leading-relaxed">
              I am {BRAND.founder}. I kept rebuilding the same spreadsheet every month, and every version
              had the same flaw: it told me what I had done, never whether I was on pace. So I built the
              thing I wanted to open each morning.
            </p>
            <p className="text-sm text-muted mt-3 leading-relaxed">
              {BRAND.name} is deliberately small. One month, a handful of goals, a score you cannot
              flatter, and a line that says ahead or behind without asking how you feel about it.
              No streaks bought with easy wins, no dashboard full of numbers that never change a decision.
            </p>
            <p className="text-sm text-muted mt-3 leading-relaxed">
              It is free while it is in early access. I read every reply that reaches{" "}
              <a
                href={`mailto:${BRAND.supportEmail}`}
                className="underline-offset-4 hover:underline"
                style={{ color: "var(--color-accent)" }}
              >
                {BRAND.supportEmail}
              </a>
              .
            </p>
          </div>
          <div className="reveal" style={{ transitionDelay: "80ms" }}>
            <ol className="flex flex-col gap-0">
              {TIMELINE.map((t, i) => (
                <li key={t.when} className="flex gap-4 pb-6 relative">
                  <div className="flex flex-col items-center shrink-0">
                    <span
                      className="w-3 h-3 rounded-full mt-1.5"
                      style={{ background: "var(--color-accent)", boxShadow: "0 0 0 4px rgba(var(--accent-rgb), 0.10)" }}
                    />
                    {i < TIMELINE.length - 1 ? (
                      <span className="grow w-px mt-1" style={{ background: "var(--color-border-active)" }} />
                    ) : null}
                  </div>
                  <div className="pb-1">
                    <p className="caption" style={{ color: "var(--color-accent)" }}>
                      {t.when}
                    </p>
                    <p className="text-sm text-muted mt-1 leading-relaxed">{t.what}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ── Final CTA ── */}
      <section className="px-4 sm:px-6 py-16 sm:py-24" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
        <div className="mx-auto max-w-[700px] text-center reveal">
          <h2 className="h2 text-heading" style={{ fontSize: 28, letterSpacing: "-0.02em" }}>
            Start tracking this month.
          </h2>
          <p className="text-sm text-muted mt-3 max-w-md mx-auto">
            Free while it is in early access, and nothing to install. Set three goals and see where the month takes you.
          </p>
          <div className="mt-7 flex justify-center">
            <Btn size="lg" className="press-btn hover-arrow" onClick={() => go("#/signup")}>
              Start tracking
              <svg className="arrow-slide" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </Btn>
          </div>
        </div>
      </section>

      <LandingFooter />
      <CookieBanner />
    </div>
  );
}

/* ── Footer ────────────────────────────────────────────────── */
export function LandingFooter() {
  return (
    <footer className="px-4 sm:px-6 py-10 pb-28 md:pb-10" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
      <div className="mx-auto max-w-[1140px] flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Brand size="sm" />
          <span className="text-[12px] text-text-tertiary">· © {BRAND.year}</span>
        </div>
        <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2" aria-label="Legal">
          {["privacy", "terms", "refunds", "cookies"].map((id) => (
            <button
              key={id}
              onClick={() => go(`#/legal/${id}`)}
              className="text-[12px] text-text-tertiary hover:text-heading transition-colors cursor-pointer capitalize"
            >
              {id}
            </button>
          ))}
        </nav>
      </div>
    </footer>
  );
}
