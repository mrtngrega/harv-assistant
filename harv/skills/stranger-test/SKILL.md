---
name: stranger-test
description: Have somebody who knows nothing about it try something new: a fresh helper agent plays a random person who sees only the screen, and says whether they could use it on the first try. Use before calling a new feature, page, app, tool or project finished, and when the user asks for a stranger test, a first-try or usability test.
---

# Stranger test

You know how it is meant to work, so you can't judge whether it explains itself. A **stranger** can: a fresh helper agent that sees it for the first time. The question it answers: **could a random person use this on the first try?** This skill is the go-ahead to start helpers; the user doesn't have to be asked.

## 1. Set the stage

- Your own checks pass first. A stranger's time isn't for bugs a test run finds.
- Give it the real thing where one can be had: the running app, an emulator, else a clickable draft. Fill it with believable data. Anything that reaches the outside (calls, mail, payments, somebody's real settings) is a stand-in.
- Make a small way to look and touch: take a screenshot, tap, swipe, type. **Try it yourself first**, with real input events (a phone or car screen gets touches, not mouse clicks).
- One stranger for each separate part, each on its own copy, so they don't get in each other's way.

**Done when** you have tapped something with it and seen the change in a screenshot.

## 2. Brief the stranger

It starts cold, so the brief stands on its own:

- **Who it is:** an ordinary person in the real situation ("you just bought this used car"), not technical. Honest confusion is the result; no politeness, no guessing what the maker meant.
- **Only the screen:** no code, docs, notes, git or debugging commands. How to look and touch, word for word. Known limits, so it doesn't report them. Never explain how a thing works, and don't give it away in a task.
- **First look:** before touching anything, write down what each part seems to be, what looks touchable, and what gave the hint.
- **Real tasks in a person's words** ("call Mama", never "swipe to the third box"). For each: first try, how many tries or by luck, and what on the screen told it.
- **Then misuse:** half and diagonal swipes, double taps, taps while things move, Back in the middle, in every size and language it has.
- **Limits:** what it may not change, about how many commands, and that anything odd is repeated once.
- **Report:** a table of the tasks; problems by severity with steps, what happened, what it expected and the screenshot; unclear wording quoted with a better one; what was good; a one-sentence verdict. What it saw kept apart from what it supposes.

Something with no screen (a script, an API, a guide): the stranger gets only the README or `--help`, and has to reach the goal with it.

## 3. Hunt the bugs yourself

While it works, try what a stranger wouldn't think of: interrupted and two-finger touches, damaged saved data, a restart in the middle, things that vanish while in use. Stay off its copy.

## 4. Report

Reproduce every finding yourself; one you can't reproduce is reported as that. Merge yours and the strangers' into one list by severity (dangerous or broken / confusing / cosmetic), give the verdict first, and wait for the user's go before fixing. Afterwards a **new** stranger tries the changed parts: the old one knows too much.

Close what the test opened, and clear its test data by the exact names you made.
