// fetchwithRequestOptions merges profile headers after the adapter's headers.
// A proxy's own URL can carry authentication, but Proxy-Authorization in this
// map would travel to the model endpoint with the rest of the origin headers.
const reserved = new Set([
  "authorization",
  "proxy-authorization",
  "api-key",
  "x-api-key",
  "x-folder-id",
  "x-project",
  "host",
]);

export function hasConflictingYandexRequestOptions(options: unknown) {
  if (options === undefined || options === null) return false;
  if (typeof options !== "object" || Array.isArray(options)) return true;
  if ("verifySsl" in options && options.verifySsl === false) return true;
  if (!("headers" in options) || options.headers == null) return false;
  if (typeof options.headers !== "object" || Array.isArray(options.headers))
    return true;
  return Object.keys(options.headers).some((name) =>
    reserved.has(name.trim().toLowerCase().replaceAll("_", "-")),
  );
}
