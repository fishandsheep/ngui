/** Clipboard with a textarea fallback for contexts without the async API. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the textarea path.
    }
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}

/** Reads an uploaded file, rejecting obvious binary payloads early. */
export async function readTextFile(
  file: File,
  maxBytes = 20 * 1024 * 1024
): Promise<{ text?: string; error?: "binary" | "too-large" }> {
  if (file.size > maxBytes) return { error: "too-large" };
  const text = await file.text();
  if (text.includes("\u0000")) return { error: "binary" };
  return { text };
}
