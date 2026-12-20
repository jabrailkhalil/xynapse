import { decodeSecretLocation, SecretType } from "@xynapse/config-yaml";
import type { BrowserSerializedXynapseConfig } from "..";

export function isFreeTrialLocation(location?: string): boolean {
  if (!location) return false;
  try {
    return decodeSecretLocation(location).secretType === SecretType.FreeTrial;
  } catch {
    // Invalid legacy locations can contain private information.
    console.error(
      "Error checking for free trial API key:",
      new Error("Invalid secret location"),
    );
    return false;
  }
}

export function usesCreditsBasedApiKey(
  config: BrowserSerializedXynapseConfig | null,
): boolean {
  if (!config) return false;
  return Object.values(config.modelsByRole).some((models) =>
    models.some(
      (model) =>
        // Older hosts send the location instead of the flag.
        model.usesFreeTrialApiKey ?? isFreeTrialLocation(model.apiKeyLocation),
    ),
  );
}
