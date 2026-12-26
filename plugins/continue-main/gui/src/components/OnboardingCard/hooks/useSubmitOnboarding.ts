import { OnboardingModes } from "core/protocol/core";
import { useContext } from "react";
import { IdeMessengerContext } from "../../../context/IdeMessenger";
import { getLocalStorage, setLocalStorage } from "../../../util/localStorage";
import { useOnboardingCard } from "./useOnboardingCard";

export function useSubmitOnboarding(mode: OnboardingModes, isDialog = false) {
  const ideMessenger = useContext(IdeMessengerContext);
  const { close: closeOnboardingCard } = useOnboardingCard();

  function submitOnboarding(
    provider?: string,
    apiKey?: string,
    folderId?: string,
  ) {
    ideMessenger.post("onboarding/complete", {
      mode,
      provider,
      apiKey,
      folderId,
    });

    finishOnboarding();
    ideMessenger.post("config/openProfile", { profileId: undefined });
  }

  // Provider forms have already saved a model or imported a set. Finish the
  // UI flow without submitting an empty onboarding request a second time.
  function finishOnboarding() {
    closeOnboardingCard(isDialog);
    if (getLocalStorage("onboardingStatus") === "Started") {
      setLocalStorage("onboardingStatus", "Completed");
      ideMessenger.post("showTutorial", undefined);
    }
  }

  return {
    submitOnboarding,
    finishOnboarding,
  };
}
