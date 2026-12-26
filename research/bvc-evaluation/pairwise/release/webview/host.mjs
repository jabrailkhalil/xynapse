// The browser never has a host bridge. This function runs inside the local fixture.
export function setupHost({preview, extensionVersion, noFolder=false, onboarding=false, noPlanner=false, emptyProfile=false}) {
  Object.assign(window, {
    windowId: "fixture", vscMachineId: "fixture", vscMediaUrl: "", ide: "vscode",
    locale: "en", xynapseSurface: "core", fullColorTheme: {}, colorThemeName: "dark-plus",
    workspacePaths: noFolder ? [] : ["file:///fixture"], isFullScreen: false, outbox: [],
  });
  const settings = { extensionVersion, ide: "vscode", vsCodeUriScheme: "vscode", onboardingStatus: onboarding ? "Started" : "Completed",
    hasDismissedOnboardingCard: !onboarding };
  for (const [k,v] of Object.entries(settings)) localStorage.setItem(k, JSON.stringify(v));
  const models = emptyProfile ? [] : ["Fixture A", "Fixture B"].map((title, index) => ({
    title, provider: "openai", model: "fixture-" + index, contextLength: 8192, completionOptions: {},
  }));
  const roles = ["chat", "apply", "edit", "summarize", "autocomplete", "rerank", "embed"];
  const config = {
    slashCommands: (emptyProfile ? [] : noPlanner ? ["council"] : ["bvc", "council"]).map(name => ({
      name, source: "built-in-legacy", isLegacy: true, description: name,
      ...(preview ? { params: { bvcPreviewOnly: true } } : {}),
    })),
    contextProviders: [], tools: [], mcpServerStatuses: [], usePlatform: false, rules: [],
    modelsByRole: Object.fromEntries(roles.map(r => [r, r === "chat" ? models : []])),
    selectedModelByRole: Object.fromEntries(roles.map(r => [r, r === "chat" ? models[0] ?? null : null])),
  };
  const profile = {
    organizations: [{ id: "personal", profiles: [{
      title: "Fixture", id: "local", errors: [], profileType: "local", uri: "", iconUrl: "",
      fullSlug: { ownerSlug: "", packageSlug: "", versionSlug: "" },
    }], slug: "", selectedProfileId: "local", name: "Personal", iconUrl: "" }],
    profileId: "local", result: { config, errors: [], configLoadInterrupted: false },
    selectedOrgId: "personal",
  };
  const replies = {
    "getOpenFiles": [], "controlPlane/getEnvironment": { AUTH_TYPE: "fixture" },
    "controlPlane/getCreditStatus": { creditBalance: 0, hasCredits: false,
      hasPurchasedCredits: false, optedInToFreeTrial: false },
    "config/getSerializedProfileInfo": profile, "history/list": [], "docs/getIndexedPages": [],
    "getWorkspaceDirs": window.workspacePaths, "context/getSymbolsForFiles": {},
    "listBackgroundAgents": { agents: [], totalCount: 0 }, "context/getContextItems": [],
    "llm/compileChat": { compiledChatMessages: [], didPrune: false, contextPercentage: 0.5 },
  };
  window.vscode = {
    postMessage({ messageId, messageType, data }) {
      window.outbox.push(structuredClone({ messageType, data }));
      queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", {
        data: { messageId, messageType, data: {
          status: "success", done: true, content: replies[messageType],
        } },
      })));
    },
  };
}
