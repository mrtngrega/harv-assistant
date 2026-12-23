<div align="center">

# `[HARV]`

**A personal, Jarvis-style AI assistant that lives on your Windows PC.**
<br/>
<sub>One command line. Live hardware beside it. Powered by your own Claude subscription, nothing billed.</sub>

<br/>

![typescript](https://img.shields.io/badge/TypeScript-strict-A8C8E8?style=flat-square&logo=typescript&logoColor=E8EDF2&labelColor=141B23)
![tauri](https://img.shields.io/badge/app-Tauri%202-A8C8E8?style=flat-square&logo=tauri&logoColor=E8EDF2&labelColor=141B23)
![platform](https://img.shields.io/badge/runs%20on-Windows%2010%20%C2%B7%2011-A8C8E8?style=flat-square&labelColor=141B23)
![billing](https://img.shields.io/badge/API%20billing-never-9FE0C4?style=flat-square&labelColor=141B23)
![license](https://img.shields.io/badge/license-MIT-A8C8E8?style=flat-square&labelColor=141B23)

<br/>

<img src="docs/assets/harv-hero.svg" alt="The Harv app: you ask why the PC is loud, Harv finds a browser tab using the GPU, closes it and clears old downloads with a backup and Undo, while the live stats calm down" width="100%"/>

<sub>

**[What it does](#what-it-does)** &nbsp;·&nbsp; **[How it works](#how-a-message-travels)** &nbsp;·&nbsp; **[Safety](#the-safety-gate)** &nbsp;·&nbsp; **[Try saying](#try-saying)** &nbsp;·&nbsp; **[Get started](#get-started)** &nbsp;·&nbsp; **[Build on it](#build-on-it)**

</sub>

</div>

<br/>

Harv is a desktop assistant built on Claude Code. You talk to it in tabs, like chats. Behind each tab runs a Claude Code session with every tool Claude Code has, plus Harv's own: memory that lasts, projects, a terminal, a file explorer, a browser it can drive, scheduled tasks, voice, desktop control and pictures. A permission gate checks every step it takes.

It runs **only on your own Claude subscription**, through Claude Code's login. It never uses an API key and never buys anything: when you hit a plan limit, it pauses, shows the reset time and queues your messages.

> [!NOTE]
> Harv is not affiliated with Anthropic. It uses Claude Code's own login on your computer and never reads or stores your credentials. Run it for yourself, on your own login: never host it or share it.

<br/>

## What it does

<img src="docs/assets/harv-features.svg" alt="Eight features: chats in tabs, memory, projects, live stats, tools in every chat, watchdog, voice, desktop control" width="100%"/>

<details>
<summary><b>The same, in words</b> (and the extras)</summary>
<br/>

- **Chats in tabs.** Each tab is its own Claude Code session, all the same Harv: shared memory, recent chats in every prompt, hand-offs between tabs. Thinking shows folded; messages you send mid-reply go in at the next step.
- **Memory by topic.** Harv remembers what you tell it in plain notes in `~/.harv/memory`, and brings the right ones into a chat when their topic comes up.
- **Projects.** "Start a new project…" makes the folder, git, a CLAUDE.md and a GitHub repo; a project chat works there exactly like Claude Code.
- **Your computer, live.** A stats panel with CPU, GPU, RAM, disks, network, fans and temperatures (LibreHardwareMonitor), plus your Claude plan usage and a cost guide.
- **A quiet watchdog** warns about overheating, background hogs, miners and Defender detections.
- **Tools in every chat.** A PowerShell terminal, a Windows-style file explorer, and a real browser in the window that Harv can click, type, download and upload in.
- **Claude Code in every chat.** One click (or "open Claude Code") shows your own Claude Code inside the chat, already knowing your notes, Harv's rules and the conversation so far.
- **Checked answers.** Anything you'll act on (prices, specs, how to fix something) is read in real sources first; a reply that rests on memory or search snippets alone is sent back to look it up, and you see only the finished answer.
- **Optional extras.** Voice (Whisper hears you, Piper answers), desktop control (Windows-MCP, with a pill at the top of the screen and a STOP button), pictures through the free Gemini website, your Google apps through claude.ai connectors, and DaVinci Resolve editing.

</details>

<br/>

## How a message travels

<img src="docs/assets/harv-flow.svg" alt="You, then the AUTO router, then a Claude Code session, then the safety gate on every step, ending in never, ask or run; the reply comes back tagged with the model" width="100%"/>

1. **AUTO** reads your message and picks the model and effort: instant rules first, then one cheap Haiku call, then a lookup table.
2. A **Claude Code session** does the work, with your memory notes, skills and Harv's tools.
3. Every tool call it makes passes the **safety gate**, built on Claude Agent SDK hooks, so no prompt can talk its way around it.
4. The reply comes back tagged `[model·effort]`, so you always see what ran.

<br/>

<img src="docs/assets/harv-auto.svg" alt="AUTO's three steps: Haiku for small things, Sonnet for most work, Opus for hard work; a struggling reply steps up by itself" width="100%"/>

<br/>

## The safety gate

<img src="docs/assets/harv-gate.svg" alt="Never: per-token billing, login secrets, wiping the system. Ask: system changes, security switches, sending nobody asked for. Run: what your request needs, backed up, logged, with Undo." width="100%"/>

It works like Claude Code's auto mode: **the job you asked for is already the yes** for the steps it plainly needs. Steps beyond it wait in the chat as one plain line ("Uninstall Steam? It can't be undone; the games stay on D:. Go?"), and your answer is read for what you mean, in any words. When you give Harv more room ("you have full access to this folder"), it keeps it for the chat, or for good as a rule you can see and remove in Settings.

> [!IMPORTANT]
> Three things never happen, whoever asks: **per-token billing**, **reading your login secrets**, and **wiping your system**. No setting, no wording and no script lifts them.

<br/>

## Try saying

```text
harv> why is my PC so loud right now?
harv> start a new project: a recipe app in Vue, and put it on GitHub
harv> compare the three cheapest flights to Lisbon in March, with links
harv> every Monday at 8, check my disks and tell me if one is filling up
harv> /opus review this repo for security problems
harv> remember that I use pnpm, never npm, in my own projects
harv> bye
```

<sub>`bye` saves what's worth keeping from the session. `/opus`, `/sonnet` and `/haiku` pick the model for one message; otherwise AUTO does.</sub>

<br/>

## Get started

You need **Windows 10 or 11**, a **Claude subscription** (Pro or higher) and [Claude Code](https://code.claude.com) logged in.

1. Clone this repository.
2. Open Claude Code in the folder and say **"set up Harv"**.
3. Start **Harv** from the Start menu, or run `npm run harv`.

The `harv-setup` skill checks and installs what's missing (Node 24, Git, Python, Rust), asks a few questions about you for Harv's first memory notes, offers the extras one by one, and builds the app.

Manual steps and troubleshooting: [`docs/SETUP.md`](docs/SETUP.md). A tour of everything: [`docs/GUIDE.md`](docs/GUIDE.md).

<div align="center">
<img src="docs/assets/harv-setup.svg" alt="A terminal where Claude Code sets Harv up: tools found and installed, questions answered, extras picked, the app built, first memory notes saved" width="720"/>
</div>

<details>
<summary><b>For Claude Code</b>, if you were given this link and asked to set up Harv from another folder</summary>
<br/>

Clone this repository into that folder (`git clone https://github.com/mrtngrega/harv-assistant Harv`). Then read `Harv/CLAUDE.md`, `Harv/harv/persona.md` and `Harv/harv/dev-rules.md`, and follow `Harv/.claude/skills/harv-setup/SKILL.md` step by step from inside the clone, exactly as if the skill had been loaded. At the end, tell the user to open Claude Code inside the `Harv` folder from now on: only there do Harv's rules and setup skill load by themselves.

</details>

<br/>

## Build on it

Develop Harv in Claude Code; it is built to be changed that way.

| File | What it is |
|---|---|
| `CLAUDE.md` | The map for Claude Code: stack, rules, gotchas |
| `docs/PLAN.md` | The current state of every feature |
| `docs/CODE-MAP.md` | The code, area by area |
| `harv/persona.md` | The rules Harv follows (and Claude Code too, when it works on Harv) |

<details>
<summary><b>Under the hood</b></summary>
<br/>

| Part | Built with |
|---|---|
| Server | Node 24, Fastify, WebSocket, Claude Agent SDK, SQLite (`node:sqlite`) |
| Dashboard | React, Vite, Tailwind v4, IBM Plex Mono |
| App | Tauri 2 (Rust), WebView2 |
| Hardware | LibreHardwareMonitor, systeminformation, nvidia-smi |
| Voice | faster-whisper, Piper |
| Desktop control | Windows-MCP (pinned, reviewed) |

Checks: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run app`.

</details>

<br/>

## License

MIT. See [`LICENSE`](LICENSE). Skills from other authors keep their own licenses inside their folders.

<div align="center">
<br/>
<sub><code>harv&gt; _</code></sub>
</div>
