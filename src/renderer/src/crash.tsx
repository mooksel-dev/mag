import React from "react";
import { reasonOf } from "./reason.ts";

type CrashProps = { readonly children: React.ReactNode };
type CrashState = { readonly error: unknown };

/**
 * What the window shows when a part of it could not be drawn: the reason, and a way on. Without it React takes the
 * whole window down, and the person looks at an empty one.
 */
// eslint-disable-next-line no-restricted-syntax -- React catches an error of rendering only in a class
export class Crash extends React.Component<CrashProps, CrashState> {
  state: CrashState = { error: null };

  static getDerivedStateFromError(error: unknown): CrashState {
    return { error };
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="empty-app" role="alert">
        <h1>mag could not draw this window</h1>
        <p>{reasonOf(this.state.error)}</p>
        <p>Your sessions go on: they do not run in the window.</p>
        <button className="btn" onClick={() => window.location.reload()}>
          Reload the window
        </button>
      </div>
    );
  }
}
