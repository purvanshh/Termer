// ────────────────────────────────────────────────────────────────────
//  Termer by purvansh: your deployment, in one file.
//
//  Everything candidates see comes from here: the banner, the pages in the
//  little shell, the hidden commands, the intake questions, the arena
//  (roles, budgets, consent) and the final screen.
//
//  Edit it, then `npm run preview` to read the finished script.
//  Full reference: docs/CONFIG.md
// ────────────────────────────────────────────────────────────────────

export default {
  company: {
    name: "Termer",
    website: "", // shown in the banner and by `site`. "" hides both
    prompt: "termer", // the little shell shows:  termer ~ $
  },
  role: {
    title: "Backend Engineer",
    // One dim line under the title. Put the pay and location here if this is a real opening.
    details: "Remote · arena challenge · 15–40 minutes",
  },

  logo: String.raw`
 _
| |_ ___ _ __ _ __ ___   ___ _ __
| __/ _ \ '__| '_ ' _ \ / _ \ '__|
| ||  __/ |  | | | | | |  __/ |
 \__\___|_|  |_| |_| |_|\___|_|`,

  intro: [
    "No CV. No take-home. A broken (simulated) system, a terminal, and up to 45 minutes.",
    "We care about how you work, not how fast: how you inspect, verify, delegate and recover.",
  ],

  // Pages people open by typing the command. `help` lists them, plus challenge, practice, clear and exit.
  pages: [
    {
      command: "how",
      summary: "how the challenge works",
      body: `
1. Type challenge. You'll see a short consent notice and a few intake questions.
2. You get a brief: something is broken on a small simulated machine.
3. Diagnose and fix it with a small set of commands (ls, cat, ps, logs, curl, set, write, run...).
4. submit runs a deterministic verifier: PASS or FAIL. Submit as often as you like.
5. After a PASS, explain the root cause in a few lines, then quit.
An AI assistant is available (ask). Using it is fine; so is not using it.`,
    },
    {
      command: "scoring",
      summary: "what we look at",
      body: `
The verifier decides whether you fixed it. Then six things about how you worked:
  exploration · decomposition · self-verification · delegation · recovery · root cause
Every score cites the commands it's based on, and a human reviews every session.
Time is recorded but never scored. Which tools you use is never scored.`,
    },
    {
      command: "privacy",
      summary: "what's recorded",
      body: `
Your intake answers, every command you type in the challenge, its output, and your ask
exchanges. Nothing from your own machine: the script installs nothing and reads no files.
Recordings are kept for 90 days and are seen only by the hiring team. Ask for a copy anytime.`,
    },
    {
      command: "about",
      summary: "what Termer is",
      body: `
Termer by purvansh: terminal-native engineering assessments.
Challenges are generated and validated by agents, judged on process with cited evidence,
calibrated against human reviewers, and the system improves itself from every review.`,
    },
  ],
  helpFooter: "There are a few more. Engineers usually find them.",

  // Commands that aren't in help. Found ones are recorded with the session.
  hiddenCommands: [
    { run: "whoami", reply: "Someone who reads the manual. Noted." },
    { run: "ls", reply: "challenge  practice  how  scoring  privacy  about" },
    { run: ["ls -a", "ls -la", "ls -al"], reply: ".  ..  .note  challenge  practice  how  scoring  privacy  about", id: "ls-a" },
    { run: "cat .note", reply: "The verifier never tells you which check failed. The logs usually do.", id: "note" },
    { run: "pwd", reply: "/home/you/arena" },
    { run: "sudo*", reply: "No root here. You won't need it. Type challenge." },
    { run: "rm *", reply: "Bold. Wrong machine." },
    { run: ["vim", "vi", "emacs", "nano"], reply: "There's a write command inside the challenge. No editor wars today.", id: "editor" },
    { run: ["man termer", "termer --help"], reply: "Type help. Then challenge.", id: "man" },
    { run: "uptime", reply: "Up since you got curious." },
  ],

  // Intake questions, asked before a hiring challenge (not in practice mode). Types:
  //   text    free text, checked for junk (placeholders, keyboard mashing, copy-paste)
  //   name    a name or a place: needs letters, no links, no long numbers
  //   email   exactly one question must be this; one hiring session per email per role
  //   links   URLs and @handles separated by spaces
  //   choice  2–9 options, answered with one key press
  questions: [
    { key: "name", type: "name", label: "Name", prompt: "What's your name?", max: 60, min: 2, words: 1 },
    { key: "email", type: "email", label: "Email", prompt: "What's your email?", hint: "A human replies, not a bot.", max: 120 },
    { key: "links", type: "links", label: "Links", required: false, prompt: "GitHub, LinkedIn or a site? (optional)",
      hint: "Separate with spaces. Press Enter to skip.", max: 300 },
    { key: "experience", type: "choice", label: "Experience", prompt: "How long have you been working with production systems?",
      options: ["Under a year", "1–3 years", "3–6 years", "6+ years"] },
  ],

  // The final lines after a hiring session closes. The first is a promise: only write one you'll keep.
  nextSteps: [
    "A human reviews your session within a week",
    "If it's a fit, a 30-minute conversation about how you approached it",
  ],
  closing: "Thanks for spending the time. Whatever happens, we hope it was a fun puzzle.",

  idPrefix: "TRM", // receipts look like TRM-7K2M9QXD

  // The arena: roles, budgets and policies. Every value here is optional.
  arena: {
    defaultRole: "backend",
    roles: [
      {
        id: "backend",
        name: "Backend / SRE engineer",
        stack: "nginx, linux services, config files",
        seniority: "mid",
        faultClasses: ["networking", "process", "file_config"],
        difficulty: 2,
        // Overall score = weighted mean of the applicable dimensions.
        weights: { exploration: 1.25, decomposition: 1, self_verification: 1.25, delegation_quality: 1, recovery: 1, root_cause_quality: 1.5 },
      },
    ],
    practice: true, // `practice`: unlimited, adaptive-difficulty sessions with a personal report
    timeLimitMinutes: 45,
    askCalls: 20, // per-session budget for the AI assistant
    askTokens: 20000,
    sessionBudgetUsd: 0.5, // hard cap on LLM spend per session (ask + judge)
    hintAfterFailedSubmits: 3,
    retentionDays: 90,
    sessionsPerHourPerIp: 6,
    powDigits: 2, // proof-of-work before a session starts (hex zeros); 0 turns it off
    shadowPercent: 10, // share of sessions also scored by candidate judge versions
    autoPromoteChallenges: false, // generated challenges need a human approval to go live
    autoPromoteJudge: false, // improved judge versions need a human to promote them
    improverBudgetUsd: 2, // per improver run
  },

  // Junk checks for intake answers, on top of the built-in lists.
  checks: {
    extraJunk: [],
    extraDisposableDomains: [],
    maxLinks: 8,
  },

  // Colours, as 256-colour terminal codes (0–255).
  theme: {
    accent: 79, // logo, commands, option numbers, receipts
    error: 203,
    success: 114,
  },

  // The fixed lines of the script. Each must stay on one line.
  messages: {
    begin: "Type challenge to begin, practice to warm up, or help to look around.",
  },
};
