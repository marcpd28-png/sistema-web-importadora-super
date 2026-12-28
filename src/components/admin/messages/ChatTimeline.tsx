"use client";

import { Component, createRef, type ReactNode } from "react";
import { historyWindow } from "@/lib/history-window";

type Props<T> = {
  rows: T[];
  renderMessage: (row: T, index: number) => ReactNode;
  onOlder?: () => void;
  autoOlder?: boolean;
  loadingOlder?: boolean;
  empty?: ReactNode;
  live?: boolean;
  followResize?: boolean;
};
type State = { focus: string | null };
type Snapshot = { row: Element; top: number } | "tail" | null;

// Measure the actual on-screen row before React alters the DOM. Using a
// guessed row height (or the total scroll height) jumps on photos and PDFs.
export class ChatTimeline<T extends { id: string }> extends Component<Props<T>, State, Snapshot> {
  state: State = { focus: null };
  private panel = createRef<HTMLDivElement>();
  private resize?: ResizeObserver;
  private pinnedToEnd = true;

  componentDidMount() {
    this.scrollToEnd();
    this.observeResize();
  }

  componentWillUnmount() {
    this.resize?.disconnect();
  }

  private observeResize() {
    this.resize?.disconnect();
    const el = this.panel.current;
    if (!el || !this.props.followResize || typeof ResizeObserver === "undefined") return;
    this.pinnedToEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    this.resize = new ResizeObserver(() => {
      if (el.clientHeight && this.pinnedToEnd && !this.state.focus) this.scrollToEnd();
    });
    this.resize.observe(el);
  }

  getSnapshotBeforeUpdate(previous: Props<T>, state: State): Snapshot {
    const el = this.panel.current;
    if (!el || (previous.rows === this.props.rows && state.focus === this.state.focus &&
      previous.loadingOlder === this.props.loadingOlder && !!previous.onOlder === !!this.props.onOlder)) return null;
    const range = historyWindow(previous.rows, state.focus);
    if (!previous.rows.length || (!this.state.focus && range.end === previous.rows.length &&
        el.scrollHeight - el.scrollTop - el.clientHeight < 100)) return "tail";
    const border = el.getBoundingClientRect().top;
    for (const row of el.querySelectorAll(":scope > .message-bubble")) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom > border) return { row, top: rect.top - border };
    }
    return null;
  }

  componentDidUpdate(previous: Props<T>, _state: State, snapshot?: Snapshot) {
    if (previous.followResize !== this.props.followResize) this.observeResize();
    const el = this.panel.current;
    if (snapshot === "tail") this.scrollToEnd();
    else if (el && snapshot && snapshot.row.parentNode === el) {
      // The desktop shell uses CSS zoom. Rects are scaled, scrollTop isn't.
      const panel = el.getBoundingClientRect();
      const scale = panel.height / el.offsetHeight || 1;
      el.scrollTop += (snapshot.row.getBoundingClientRect().top - panel.top - snapshot.top) / scale;
    }
  }

  private scrollToEnd = () => {
    const el = this.panel.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  showLatest = () => {
    this.pinnedToEnd = true;
    this.setState({ focus: null }, this.scrollToEnd);
  };

  private earlier = () => {
    const { rows, onOlder, loadingOlder } = this.props;
    const { start } = historyWindow(rows, this.state.focus);
    if (rows[start]) this.setState({ focus: rows[start].id });
    if (!start && !loadingOlder) onOlder?.();
  };

  private later = () => {
    const { rows } = this.props;
    const { end } = historyWindow(rows, this.state.focus);
    this.setState({ focus: end < rows.length ? rows[end - 1].id : null });
  };

  private scroll = () => {
    const el = this.panel.current;
    if (!el || !this.props.rows.length) return;
    const { rows, autoOlder, loadingOlder, onOlder } = this.props;
    const { start, end } = historyWindow(rows, this.state.focus);
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    this.pinnedToEnd = remaining < 60 && end === rows.length && !this.state.focus;
    if (el.scrollTop < 120 && (start || (autoOlder && onOlder && !loadingOlder))) this.earlier();
    else if (remaining < 100 && (end < rows.length || this.state.focus)) this.later();
  };

  render() {
    const { rows, renderMessage, loadingOlder, onOlder, empty, live } = this.props;
    const { start, end } = historyWindow(rows, this.state.focus);
    return <div className="chat-messages" ref={this.panel} onScroll={this.scroll} aria-live={live ? "polite" : undefined}>
      {loadingOlder && !start ? <div className="messages-list-loader">Cargando mensajes antiguos…</div>
        : (start || onOlder) ? <button className="messages-load-older" type="button" onClick={this.earlier}>Ver mensajes anteriores</button> : null}
      {rows.length ? rows.slice(start, end).map((item, index) => renderMessage(item, start + index)) : empty}
      {end < rows.length && <button className="messages-load-older" type="button" onClick={this.later}>Ver mensajes más recientes</button>}
    </div>;
  }
}
