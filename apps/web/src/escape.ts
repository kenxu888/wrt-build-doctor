const entities: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
};

/** For text nodes and quoted HTML attributes. Never interpolate input into JS, CSS or URLs. */
export function escapeHtml(text: string | number): string {
  return String(text).replace(/[&<>"']/g, char => entities[char]!);
}
