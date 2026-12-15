// Modal dialogs: which one is open, and what it holds, comes from the root's state.
// Spec: docs/spec/ui.md「モード」

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { AboutLink } from "../api/types";
import { formatBuildTime } from "../model/buildTime";
import { isImeKey, modsOf } from "../model/input";
import { NO_MODS, type Mods } from "../model/navigation";
import { dialogView, type DialogVM } from "../presenters/chrome";
import { useView } from "../presenters/view";
import { dispatch } from "../root/dispatch";
import "../styles/chrome.css";

function Frame(props: { title: string; onOk?: () => void; focusOk?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    // Nothing behind the dialog is pressed through it.
    <div className="dlg-overlay" onMouseDown={(e) => e.stopPropagation()}>
      <div className={props.wide ? "dlg wide" : "dlg"} role="dialog" aria-label={props.title}>
        <div className="dlg-title">{props.title}</div>
        <div className="dlg-body">{props.children}</div>
        <div className="dlg-buttons">
          {props.onOk && (
            <button type="button" className="dlg-btn default" onClick={props.onOk} autoFocus={props.focusOk}>
              OK
            </button>
          )}
          <button type="button" className="dlg-btn" onClick={() => dispatch({ type: "dialog.close" })}>
            {props.onOk ? "キャンセル" : "閉じる"}
          </button>
        </div>
      </div>
    </div>
  );
}

function TextDialog({ vm }: { vm: Extract<DialogVM, { kind: "text" }> }) {
  // The text being typed is the dialog's own until it is confirmed.
  const [text, setText] = useState(vm.initial);
  const input = useRef<HTMLInputElement>(null);
  // Numbers, not the array: the view model is made again when the tabs change, and that must
  // not undo what is being typed.
  const [selStart, selEnd] = vm.selection ?? [-1, -1];
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    if (selStart < 0) el.setSelectionRange(0, el.value.length);
    else el.setSelectionRange(selStart, selEnd);
  }, [selStart, selEnd]);

  const confirm = (value: string, mods: Mods) => dispatch({ type: "dialog.confirm", text: value, mods });
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter that confirms a Japanese conversion is not the end of the input.
    if (e.key === "Enter" && !isImeKey(e)) {
      e.preventDefault();
      confirm(text, modsOf(e));
    }
  };
  return (
    <Frame title={vm.title} onOk={() => confirm(text, NO_MODS)}>
      <label className="dlg-label">
        {vm.label}
        <input
          ref={input}
          className="dlg-input"
          value={text}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      {vm.history.length > 0 && (
        <ul className="dlg-history">
          {vm.history.map((h) => (
            <li
              key={h}
              onClick={() => {
                setText(h);
                input.current?.focus();
              }}
              onDoubleClick={() => confirm(h, NO_MODS)}
            >
              {h}
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

function ChecklistDialog({ vm }: { vm: Extract<DialogVM, { kind: "checklist" }> }) {
  // Which rows are checked is the dialog's own until it is confirmed. All that can be, at first.
  const [checked, setChecked] = useState(() => vm.rows.map((r) => !r.disabled));
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  // The first row that can be checked has the focus; with none, OK has it.
  const first = vm.rows.findIndex((r) => !r.disabled);
  useEffect(() => boxes.current[first]?.focus(), [first]);

  const confirm = () => dispatch({ type: "dialog.chosen", chosen: checked.flatMap((c, i) => (c ? [i] : [])) });
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      confirm();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const now = boxes.current.findIndex((b) => b === document.activeElement);
      const next = Math.min(vm.rows.length - 1, Math.max(0, now + (e.key === "ArrowDown" ? 1 : -1)));
      boxes.current[next]?.focus();
    }
  };
  return (
    // With no row to check, OK (which Enter presses) has the focus.
    <Frame title={vm.title} onOk={confirm} focusOk={first < 0} wide>
      <div className="dlg-label">{vm.label}</div>
      {vm.rows.length > 0 && (
        <ul className="dlg-checklist" onKeyDown={onKeyDown}>
          {vm.rows.map((r, i) => (
            <li key={i} className={r.windowStart ? "window-start" : undefined}>
              <label>
                <input
                  ref={(el) => {
                    boxes.current[i] = el;
                  }}
                  type="checkbox"
                  checked={checked[i]}
                  disabled={r.disabled}
                  onChange={() => setChecked((c) => c.map((v, j) => (j === i ? !v : v)))}
                />
                <span className="dlg-check-text">
                  <div>{r.name}</div>
                  {r.sub && <div className="dlg-check-sub">{r.sub}</div>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

/** A link of the About dialog: a button (not `<a href>`), opened by the backend in the default browser. */
function LinkButton({ link, children }: { link: AboutLink; children: ReactNode }) {
  return (
    <button type="button" className="dlg-link" onClick={() => dispatch({ type: "about.link", link })}>
      {children}
    </button>
  );
}

function AboutDialog({ vm }: { vm: Extract<DialogVM, { kind: "about" }> }) {
  return (
    <Frame title={vm.title}>
      <div className="dlg-about">
        <div className="dlg-about-name">Vesta</div>
        <div>バージョン {vm.version}</div>
        <div>ビルド {formatBuildTime(__BUILD_TIME__)}</div>
        <p>タブ型ファイラ Avesta を参考に、使いやすい形でリメイクしたものです。</p>
        <div>
          制作：
          <LinkButton link="site">tokage works</LinkButton>
        </div>
        <div className="dlg-about-links">
          <LinkButton link="github">このツールのページ（GitHub）</LinkButton>
          <LinkButton link="x">X</LinkButton>
          <LinkButton link="booth">BOOTH</LinkButton>
        </div>
        <p>MIT ライセンス。アイコンは Lucide（ISC ライセンス）。</p>
      </div>
    </Frame>
  );
}

export function Dialogs() {
  const vm = useView(dialogView);
  if (!vm) return null;
  if (vm.kind === "about") return <AboutDialog vm={vm} />;
  // `key`: each list starts with its own checks.
  if (vm.kind === "checklist") return <ChecklistDialog key={vm.title} vm={vm} />;
  // `key`: a dialog opened anew starts from its own initial text.
  return <TextDialog key={vm.title} vm={vm} />;
}
