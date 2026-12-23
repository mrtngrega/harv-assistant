import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { claudeTerminalId, terminalId } from '@harv/shared';
import { terminalStart } from '../../lib/chatStore.ts';
import { onServerMessage, sendMessage } from '../../lib/socket.ts';
import { useSettings } from '../../lib/useHarvSocket.ts';

/** The 16 terminal colours in the dashboard's own tones (Mission Control Glass), readable on the glass. */
const PALETTE = {
  black: '#1b2733',
  red: '#f08a8a',
  green: '#8fd0a8',
  yellow: '#f2b880',
  blue: '#8ab4e0',
  magenta: '#b9a8e8',
  cyan: '#8fd0d8',
  white: '#c9d4df',
  brightBlack: '#6f8193',
  brightRed: '#ffa8a8',
  brightGreen: '#b0e4c4',
  brightYellow: '#ffd2a4',
  brightBlue: '#a8c8e8',
  brightMagenta: '#d2c6f5',
  brightCyan: '#b4e6ec',
  brightWhite: '#f3f7fb',
};
const SOLID = '#121b25';

/**
 * A chat's PowerShell, or its Claude Code (`claude`, docs/PLAN.md §6ah): xterm.js on top of the server's
 * pseudo-terminal, in the look of Settings › Appearance › Terminal and Claude Code.
 */
export function TerminalView({ chatId, claude = false }: { chatId: string; claude?: boolean }) {
  const id = claude ? claudeTerminalId(chatId) : terminalId(chatId);
  const host = useRef<HTMLDivElement>(null);
  // From a server before 2026-12-19 the terminal settings are missing: the defaults then.
  const { accent, terminalSize = 13, terminalGlass = true, terminalCursor = 'bar' } = useSettings();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new Terminal({
      fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
      fontSize: terminalSize,
      cursorBlink: true,
      cursorStyle: terminalCursor,
      allowTransparency: terminalGlass,
      scrollback: 5000,
      // The glass itself, or the panel's dark blue, so the terminal sits in the dashboard instead of a black box.
      theme: {
        ...PALETTE,
        background: terminalGlass ? 'rgba(18,27,37,0)' : SOLID,
        foreground: '#e8edf2',
        cursor: accent,
        selectionBackground: 'rgba(168,200,232,0.3)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);

    const resize = () => {
      try {
        fit.fit();
        sendMessage({ type: 'term.resize', id, cols: term.cols, rows: term.rows });
      } catch {
        // Hidden or zero-sized.
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    let ended = false;
    const attach = (more: { cwd?: string } = {}) => {
      ended = false;
      // The size goes with it: a full-screen program drew its first screen at the wrong one.
      fit.fit();
      sendMessage({ type: 'term.attach', id, cols: term.cols, rows: term.rows, ...more });
    };
    const typed = term.onData((data) => {
      // The shell after Claude Code's /exit was closed too: Enter opens Claude Code again, in the same session.
      if (ended && claude) return data === '\r' ? attach() : undefined;
      sendMessage({ type: 'term.input', id, data });
    });
    const off = onServerMessage((msg) => {
      if (msg.type === 'term.data' && msg.id === id) {
        if (msg.reset) term.reset();
        const restored = msg.restored ?? [];
        if (restored.length) {
          // From before a restart: grey, then a screen's worth of lines so it sits in the scrollback
          // (PowerShell clears the screen when it starts).
          term.write(`${restored.map((l) => `\x1b[90m${l}\x1b[0m`).join('\r\n')}${'\r\n'.repeat(term.rows)}`);
        }
        term.write(msg.data, () => {
          // Show the end of the old output and the new prompt together.
          if (restored.length) term.scrollLines(-Math.floor(term.rows / 2));
        });
      } else if (msg.type === 'term.exit' && msg.id === id) {
        ended = true;
        term.write(
          claude
            ? `\r\n\x1b[90m[Claude Code closed${msg.code ? ` with code ${msg.code}` : ''}. Press Enter to open it again where you left off.]\x1b[0m\r\n`
            : `\r\n\x1b[90m[PowerShell exited with code ${msg.code}. Close it in the view menu (top right) and open it again.]\x1b[0m\r\n`,
        );
      } else if (msg.type === 'hello') {
        // Reconnected (e.g. the server restarted): ask for the output again.
        attach();
      }
    });
    // Starts the shell (in the folder the explorer asked for, if any), or shows whatever ran while it wasn't showing.
    const cwd = claude ? undefined : terminalStart.get(chatId);
    if (!claude) terminalStart.delete(chatId);
    attach(cwd ? { cwd } : {});
    resize();
    term.focus();

    return () => {
      off();
      typed.dispose();
      observer.disconnect();
      term.dispose();
    };
  }, [id, chatId, claude, accent, terminalSize, terminalGlass, terminalCursor]);

  return (
    // The padding sits on a wrapper: xterm's fit reads its host's CSS height, which with the padding
    // on the host itself fit a row too many (4 px over the panel's edge: the full review, R6).
    <div
      className="flex min-h-0 flex-1 flex-col px-3 py-2"
      style={{ background: terminalGlass ? 'rgb(10 16 24 / 0.35)' : SOLID }}
      onClick={(e) => e.currentTarget.querySelector('textarea')?.focus()}
    >
      <div ref={host} className="harv-term min-h-0 flex-1" />
    </div>
  );
}
