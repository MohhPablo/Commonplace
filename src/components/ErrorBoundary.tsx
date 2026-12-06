import { Component, type ErrorInfo, type ReactNode } from "react";
import { InlineError } from "./InlineError";

interface Props {
  children: ReactNode;
  fallbackMessage?: string;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled via inline recovery UI without exposing internals.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="screen-pad">
          <InlineError>
            {this.props.fallbackMessage ??
              "Something went wrong loading this view. Your saved data is safe."}
          </InlineError>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="native-secondary press mt-2"
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
