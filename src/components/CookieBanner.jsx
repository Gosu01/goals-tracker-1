import { useState } from "react";
import { Btn } from "./ui";
import { BRAND } from "../lib/brand";
import { cookieChoice, loadAnalytics, setCookieChoice } from "../lib/cookieConsent";

export default function CookieBanner() {
  const [choice, setChoice] = useState(() => cookieChoice());

  if (choice) return null;

  const decide = (value) => {
    setCookieChoice(value);
    setChoice(value);
    if (value === "accepted") loadAnalytics();
  };

  return (
    <div
      className="cookie-banner-in fixed z-[70] inset-x-3 bottom-3 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:max-w-[420px]"
      role="region"
      aria-label="Cookie notice"
    >
      <div className="cookie-card p-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="text-xs leading-relaxed text-muted grow">
          We use analytics cookies to see how {BRAND.name} is used. They load only if you accept.
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <Btn size="sm" variant="secondary" onClick={() => decide("declined")}>
            Decline
          </Btn>
          <Btn size="sm" onClick={() => decide("accepted")}>
            Accept
          </Btn>
        </div>
      </div>
    </div>
  );
}
