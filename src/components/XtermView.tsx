import { useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { CLISession } from '../engine/cliSession.ts';
import { LineEditor } from '../engine/lineEditor.ts';
import { renderMonitorInterfaceTraffic } from '../engine/renderers.ts';
import type { EvaluationResult } from '../engine/types.ts';

export interface XtermViewProps {
  readonly nodeId: string;
  readonly session: CLISession;
  readonly isActive: boolean;
  readonly getEvaluation: () => EvaluationResult;
}

function toCrlf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

export function XtermView({ nodeId, session, isActive, getEvaluation }: XtermViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const editorRef = useRef<LineEditor>(new LineEditor());
  const monitorTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const getEvalRef = useRef(getEvaluation);

  useEffect(() => {
    getEvalRef.current = getEvaluation;
  }, [getEvaluation]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      convertEol: false,
      fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace",
      fontSize: 13,
      lineHeight: 1.25,
      theme: {
        background: '#090d14',
        foreground: '#e6edf7',
        cursor: '#38bdf8',
        selectionBackground: '#1e3a5f',
        black: '#0f172a',
        brightBlack: '#475569',
        green: '#4ade80',
        yellow: '#fbbf24',
        cyan: '#38bdf8',
        red: '#f87171',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    terminalRef.current = term;
    fitRef.current = fitAddon;

    const editor = editorRef.current;

    const redrawLine = () => {
      const prompt = session.getPrompt();
      const buf = editor.getBuffer();
      const displayed = session.isExpectingSecret() ? '*'.repeat(buf.length) : buf;
      const cursor = editor.getCursor();
      term.write(`\r\x1b[2K${prompt}${displayed}`);
      const moveLeft = buf.length - cursor;
      if (moveLeft > 0) {
        term.write(`\x1b[${moveLeft}D`);
      }
    };

    const stopMonitor = () => {
      if (monitorTimerRef.current !== null) {
        clearInterval(monitorTimerRef.current);
        monitorTimerRef.current = null;
      }
    };

    const startMonitor = () => {
      stopMonitor();
      let tick = 1;
      const writeFrame = () => {
        const evalNode = getEvalRef.current().nodes[nodeId];
        if (!evalNode) return;
        const frame = renderMonitorInterfaceTraffic(evalNode, tick);
        term.write(`\x1b[2J\x1b[H${toCrlf(frame)}\r\n`);
        tick += 1;
      };
      writeFrame();
      monitorTimerRef.current = setInterval(writeFrame, 1000);
    };

    const roleHint =
      session.getMode() === 'host'
        ? 'Linux Host CLI — type "help" for ip/ping/traceroute commands'
        : 'Junos CLI (simulated) — type "?" for help, Tab to complete';
    term.write(`\x1b[36mConnected to ${session.getHostname()}\x1b[0m (${roleHint})\r\n`);
    redrawLine();

    const disposable = term.onData((data) => {
      if (monitorTimerRef.current !== null) {
        if (data.includes('\x03')) {
          stopMonitor();
          term.write('^C\r\n');
          redrawLine();
        }
        return;
      }

      const events = editor.feed(data, {
        secretMode: session.isExpectingSecret(),
        spaceComplete:
          !session.isExpectingSecret() &&
          !session.isAwaitingMultilineLoad() &&
          session.getMode() !== 'host',
      });
      if (events.length === 0) {
        redrawLine();
        return;
      }

      for (const ev of events) {
        if (ev.type === 'interrupt') {
          session.cancelPendingPrompt();
          term.write('^C\r\n');
          redrawLine();
        } else if (ev.type === 'eof') {
          if (session.isAwaitingMultilineLoad()) {
            const done = session.finishMultilineLoad();
            term.write('^D\r\n');
            if (done.output.length > 0) {
              term.write(`${toCrlf(done.output)}\r\n`);
            }
            redrawLine();
          }
        } else if (ev.type === 'clear') {
          term.clear();
          redrawLine();
        } else if (ev.type === 'help') {
          term.write('?\r\n');
          const helpText = session.getHelp(ev.buffer);
          term.write(`${toCrlf(helpText)}\r\n`);
          redrawLine();
        } else if (ev.type === 'space-complete') {
          const comp = session.complete(ev.buffer);
          if (comp.completedLine !== undefined && comp.candidates.length === 1 && !comp.candidates[0]?.isArg) {
            editor.setBuffer(comp.completedLine);
          } else {
            editor.setBuffer(`${ev.buffer} `);
          }
          redrawLine();
        } else if (ev.type === 'complete') {
          const comp = session.complete(ev.buffer);
          if (comp.completedLine !== undefined) {
            editor.setBuffer(comp.completedLine);
          }
          if (comp.candidates.length > 1) {
            const cols = comp.candidates.map((c) => c.text).join('  ');
            term.write(`\r\n  ${cols}\r\n`);
          } else if (
            comp.completedLine === undefined &&
            comp.candidates.length === 1 &&
            comp.candidates[0]?.isArg
          ) {
            const arg = comp.candidates[0];
            term.write(`\r\n  ${arg.text}  ${arg.help}\r\n`);
          }
          redrawLine();
        } else if (ev.type === 'submit') {
          term.write('\r\n');
          const trimmed = ev.line.trim();
          const isMonitorCmd =
            !session.isExpectingSecret() &&
            session.getMode() !== 'host' &&
            /^(run\s+)?mon\S*\s+int\S*\s+tr/i.test(trimmed);

          if (isMonitorCmd) {
            startMonitor();
            continue;
          }

          const res = session.execute(ev.line);
          if (res.output === '\x1bc') {
            term.clear();
          } else if (res.output.length > 0) {
            term.write(`${toCrlf(res.output)}\r\n`);
          }
          redrawLine();
        }
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {
        // Ignore fit calls when container is temporarily hidden
      }
    });
    resizeObserver.observe(container);

    try {
      fitAddon.fit();
    } catch {
      // Ignore initial hidden fit
    }

    return () => {
      stopMonitor();
      resizeObserver.disconnect();
      disposable.dispose();
      term.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
  }, [nodeId, session]);

  useEffect(() => {
    if (!isActive) return;
    const id = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // Ignore fit errors during unmount
      }
      terminalRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [isActive]);

  return (
    <div
      ref={containerRef}
      data-testid={`terminal-panel-${nodeId}`}
      className={`xterm-pane ${isActive ? '' : 'hidden'}`}
      onClick={() => terminalRef.current?.focus()}
    />
  );
}

export default XtermView;
