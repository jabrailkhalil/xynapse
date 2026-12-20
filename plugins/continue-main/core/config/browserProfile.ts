import {
  parseConfigYaml,
  type ConfigValidationError,
} from "@xynapse/config-yaml";
import type { ProfileDescription } from "./ProfileLifecycleManager.js";

// Configuration and transport errors can quote YAML, JSON or HTTP request
// lines. Match assignments and authentication schemes, not words in guidance.
const credentialAssignment =
  /(?:^|[\s"'?&{,])(?:[\w.-]*(?:api[_-]?key|token|password|passphrase|secret|accesskey)|authorization|proxy-authorization|cookie|set-cookie|headers|x-[\w-]*auth[\w-]*)["']?\s*[:=]\s*\S/i;
const authorizationValue = /\b(?:bearer|basic|api-key)\s+[a-z0-9._~+\/=-]{8,}/i;
const authenticatedUrl = /\b(?:https?|wss?):\/\/(?:[^\s/?#]+@|\S*\?[^\s#]*=)/i;

export function browserDiagnostics(errors?: ConfigValidationError[]) {
  return errors?.map(({ message, fatal, uri }) => {
    const privateText =
      credentialAssignment.test(message) ||
      authorizationValue.test(message) ||
      authenticatedUrl.test(message);
    return {
      fatal,
      message: privateText
        ? "Check the connection settings in your profile. Private details were hidden."
        : message,
      ...(uri && !authenticatedUrl.test(uri) ? { uri } : {}),
    };
  });
}

// Rules, prompts and docs use the order and references of the original
// blocks for editing. A valid JSON subset of YAML keeps the old parsers
// working without sending the original profile, overrides or secret inputs.
function browserBlockIndex(rawYaml?: string): string | undefined {
  if (!rawYaml) return;
  try {
    const profile = parseConfigYaml(rawYaml);
    return JSON.stringify({
      name: profile.name,
      version: profile.version,
      prompts: profile.prompts?.map((p) =>
        "name" in p ? { name: p.name, prompt: "" } : { uses: p.uses },
      ),
      rules: profile.rules?.map((r) =>
        typeof r !== "string" && "uses" in r ? { uses: r.uses } : "",
      ),
      docs: profile.docs?.map((doc) =>
        "name" in doc
          ? { name: doc.name, startUrl: "", sourceFile: doc.sourceFile }
          : { uses: doc.uses },
      ),
    });
  } catch {
    // Invalid profiles can contain credentials even in a parser exception.
    return undefined;
  }
}

export function browserProfile(
  profile: ProfileDescription,
): ProfileDescription {
  return {
    id: profile.id,
    profileType: profile.profileType,
    fullSlug: profile.fullSlug,
    title: profile.title,
    iconUrl: profile.iconUrl,
    uri: profile.uri,
    rawYaml: browserBlockIndex(profile.rawYaml),
    errors: browserDiagnostics(profile.errors),
  };
}
