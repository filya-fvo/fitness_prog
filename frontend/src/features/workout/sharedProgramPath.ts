export function sharedProgramPath(value: unknown): string | null {
  return typeof value === "string" && /^\/programs\/shared\/[\da-f-]{36}$/i.test(value) ? value : null;
}
