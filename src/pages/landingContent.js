import { BRAND } from "../lib/brand";

export const STEPS = [
  {
    n: "01",
    title: "Set this month's goals",
    body: "Group them into categories, give each goal a target and a unit — sessions, hours, pages, no-spend days. Copy last month's list if it still fits.",
  },
  {
    n: "02",
    title: "Move something, most days",
    body: "Tap a goal to add what you did, or open the check-in at the end of the day and tick what happened. Both write to the same numbers.",
  },
  {
    n: "03",
    title: "Read the month, not your mood",
    body: "The rings, the pace line and the streak say whether the month is ahead or behind. Month-end, the analysis and the print report close it out.",
  },
];

export const FEATURES = [
  {
    title: "Four rings, one score",
    body: "Execution is what you do, and it is the only ring that scores. Money adds up every $ result you track. Results are weighted, Days is just the calendar.",
  },
  {
    title: "The pace line",
    body: "A dashed line runs from zero to your target across the month. Your solid line is the real progress — ahead of it reads AHEAD, below it reads BEHIND.",
  },
  {
    title: "A plan with real hours",
    body: "The Plan tab is a month calendar of time blocks. Drag them to a new day or hour, resize the edges, and repeat them daily, weekly or monthly.",
  },
  {
    title: "Notes and focus",
    body: "Each day has a note checklist, saved with its date. The focus timer runs a work/break cycle while you do the thing you wrote down.",
  },
  {
    title: "Rewards you actually claim",
    body: "Give categories reward tiers — a daily treat, a weekly night off, a monthly splurge at 80%. Claim one when you hit the threshold.",
  },
  {
    title: "Private, with an off switch",
    body: "Only you see goals, numbers and notes. The leaderboard shows your first name, last initial and streak, and Settings can hide you from it.",
  },
];

export const FAQS = [
  {
    q: "How much does it cost?",
    a: "Nothing. Paceline is free while it is in early access — no card, no trial clock, no downgrade at the end of the month. If that ever changes, you will hear it from me directly before anything is charged.",
  },
  {
    q: "Is Paceline an app or a website?",
    a: "A website that works just as well on your phone as on your laptop. Open the link, add it to your home screen if you want, and there is nothing to download.",
  },
  {
    q: "What are Execution, Money and Results?",
    a: "Execution is what you do — sessions, hours, no-spend days. That is your score. Money is what you earn or save, tracked in your own currency. Results are what you get out of it, like weight or revenue: tracked, but never scored.",
  },
  {
    q: "What does “on pace” mean?",
    a: "It means your progress so far this month is at least where a straight line from zero to your target would put you on today's date. Ahead of that line means ahead of schedule.",
  },
  {
    q: "How does the streak work?",
    a: "Move any goal on a day and the flame grows. Miss three days in a row and the streak ends, so it only stays alive while you actually keep moving.",
  },
  {
    q: "Who can see my goals?",
    a: "Nobody. Your goal names, your numbers and your notes are private to you. On the leaderboard other members see your first name, your last initial and your streak — that is all.",
  },
  {
    q: "How do you spell Paceline?",
    a: "P-A-C-E-L-I-N-E. Like the cyclist sitting at the front of the line, setting the pace for everyone else.",
  },
  {
    q: "How do I get help?",
    a: `Email ${BRAND.supportEmail}. A real person reads it. If something in the tracker looks broken, that is the fastest way to get it fixed.`,
  },
  {
    q: "Do I need a card to sign up?",
    a: "No. There is nothing to buy, so there is no card field anywhere in the app. Sign up with an email and start setting goals.",
  },
];

export const TIMELINE = [
  {
    when: "The problem",
    what: "Every month started the same way: a fresh page, twelve goals, and no idea by the 20th whether the month was going well or just felt busy.",
  },
  {
    when: "The spreadsheet",
    what: "I built a weighted monthly sheet for myself — what I do counts, what I earn is tracked, what I get is remembered. It worked, and it was ugly.",
  },
  {
    when: "Today",
    what: `${BRAND.name} is that sheet with a proper interface: same rules, one month at a time, open to anyone who wants a month that adds up.`,
  },
];
