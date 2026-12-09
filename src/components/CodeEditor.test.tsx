import { act, cleanup, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor";

describe("CodeEditor line focus", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("focuses the textarea and selects the requested line", () => {
    const ref = createRef<CodeEditorHandle>();
    render(<CodeEditor ref={ref} value={"first\nsecond line\nthird"} onChange={() => undefined} />);

    act(() => {
      ref.current?.focusLine(2);
    });

    const textarea = screen.getByRole("textbox", { name: "Nginx configuration" }) as HTMLTextAreaElement;
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe(6);
    expect(textarea.selectionEnd).toBe(17);
  });

  it("temporarily highlights the requested line", () => {
    vi.useFakeTimers();
    const ref = createRef<CodeEditorHandle>();
    const { container } = render(<CodeEditor ref={ref} value={"first\nsecond\nthird"} onChange={() => undefined} />);

    act(() => {
      ref.current?.focusLine(2);
    });

    expect(container.querySelector('.code-line-active[data-line="2"]')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1401);
    });

    expect(container.querySelector('.code-line-active[data-line="2"]')).not.toBeInTheDocument();
  });

  it("ignores invalid line numbers without throwing", () => {
    const ref = createRef<CodeEditorHandle>();
    render(<CodeEditor ref={ref} value={"first\nsecond"} onChange={() => undefined} />);
    const textarea = screen.getByRole("textbox", { name: "Nginx configuration" }) as HTMLTextAreaElement;

    expect(() => {
      act(() => {
        ref.current?.focusLine(0);
        ref.current?.focusLine(99);
      });
    }).not.toThrow();

    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(0);
  });

  it("renders line numbers for blank lines and focuses the exact blank line", () => {
    const ref = createRef<CodeEditorHandle>();
    const { container } = render(<CodeEditor ref={ref} value={"first\n\nthird"} onChange={() => undefined} />);

    expect(container.querySelector('.code-gutter-line[data-line="2"]')).toHaveTextContent("2");

    act(() => {
      ref.current?.focusLine(2);
    });

    const textarea = screen.getByRole("textbox", { name: "Nginx configuration" }) as HTMLTextAreaElement;
    expect(textarea.selectionStart).toBe(6);
    expect(textarea.selectionEnd).toBe(6);
    expect(container.querySelector('.code-line-active[data-line="2"]')).toBeInTheDocument();
    expect(container.querySelector('.code-gutter-line-active[data-line="2"]')).toBeInTheDocument();
  });

  it("escapes HTML and PCRE named captures safely without DOM injection", () => {
    const payload =
      'location ~ ^/users/(?<id>\\d+)$ {\n  return 200 "<img src=x onerror=alert(1)>"; # real comment\n  return 200 "color #fff";\n}';
    const { container } = render(<CodeEditor value={payload} onChange={() => undefined} />);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("id")).toBeNull();
    const code = container.querySelector(".code-highlight code");
    expect(code?.textContent).toContain("(?<id>\\d+)");
    expect(code?.textContent).toContain("<img src=x onerror=alert(1)>");
    // `#fff` inside quotes must not be highlighted as a comment.
    const line3 = container.querySelector('.code-line[data-line="3"]');
    expect(line3?.querySelector(".tok-comment")).toBeNull();
  });

  it("marks lines with error and warning issues in the gutter", () => {
    const { container } = render(
      <CodeEditor
        value={"line1\nline2\nline3"}
        onChange={() => undefined}
        issues={[
          {
            id: "e1",
            severity: "error",
            messageKey: "parse.unclosedBlock",
            loc: { line: 2, column: 1 },
            source: "parse"
          }
        ]}
      />
    );
    expect(container.querySelector('.code-gutter-line--error[data-line="2"]')).toBeInTheDocument();
    expect(container.querySelector('.code-line--error[data-line="2"]')).toBeInTheDocument();
  });
});
