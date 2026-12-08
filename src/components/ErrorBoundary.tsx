import { Component, type ErrorInfo, type ReactNode } from "react";
import { translate } from "../i18n";

interface ErrorBoundaryProps {
  children: ReactNode;
  onReset: () => void;
  language: "en" | "zh";
}

interface ErrorBoundaryState {
  error?: Error;
}

/**
 * The workspace recovers instead of blanking: the editor content stays in
 * React state below this boundary until the user resets.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Nginx UI crashed:", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: undefined });
    this.props.onReset();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <h1>{translate(this.props.language, { key: "error.title" })}</h1>
        <p>{translate(this.props.language, { key: "error.body" })}</p>
        <button type="button" onClick={this.reset}>
          {translate(this.props.language, { key: "error.reset" })}
        </button>
        <details>
          <summary>{translate(this.props.language, { key: "error.details" })}</summary>
          <pre>{error.stack ?? error.message}</pre>
        </details>
      </div>
    );
  }
}
