---
name: print
description: Print a PDF, a label, a picture or a mail attachment on paper, at the right size, checked before it costs paper. Use when the user asks to print something ("print this", "vytlač to").
---

# Print

Paper can't be undone, so look at the page before you send it. The file is in his mail or Drive: load the `google` skill first and get it from there.

## Windows

`scripts/print.ps1` in this skill's folder needs no other program (run it with `powershell -NoProfile -ExecutionPolicy Bypass -File`):

1. `print.ps1 -File <file> -Preview <folder>\look.png` draws every page as the printer would and prints nothing. **Read the picture:** whole page there, right way up, nothing cut.
2. The same call without `-Preview` prints it on the default printer (`-Printer "<name>"` for another, `-Pages 1-3`, `-Copies 2`, `-Paper A5`).

It keeps a PDF's real size and shrinks only what the printer can't reach. `-Actual` forces 100 %: only when the size must be exact (a template to cut out), and the preview shows nothing lost. Word, Excel and web pages: make a PDF first.

## Linux

`lpstat -p -d` lists the printers. `lp -d <printer> -o media=A4 -o fit-to-page <file>` prints; `lpstat -o` shows the queue. Look at the PDF's pages first (Read it).

## Then

Say what went to which printer, at what size, and that the queue is empty. You can't see the paper: say so. If a print came out wrong, find out why in the preview before you use another sheet.

**Done when** the queue is empty and the preview showed the whole page.
