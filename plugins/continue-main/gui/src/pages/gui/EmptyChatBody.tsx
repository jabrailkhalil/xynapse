import {
  OnboardingPreview,
  PlannerWelcome,
} from "../../components/architecture/PlannerWelcome";
import { useContext } from "react";
import { OnboardingCard } from "../../components/OnboardingCard";
import { IdeMessengerContext } from "../../context/IdeMessenger";

export interface EmptyChatBodyProps {
  showOnboardingCard?: boolean;
  noWorkspace?: boolean;
}

export function EmptyChatBody({
  showOnboardingCard,
  noWorkspace,
}: EmptyChatBodyProps) {
  const ideMessenger = useContext(IdeMessengerContext);

  if (noWorkspace) {
    return (
      <PlannerWelcome
        openFolder={() => ideMessenger.post("openFolder", undefined)}
      />
    );
  }

  if (showOnboardingCard) {
    return (
      <div className="mx-2 mt-6 space-y-4">
        <OnboardingPreview />
        <OnboardingCard />
      </div>
    );
  }

  return <PlannerWelcome />;
}
