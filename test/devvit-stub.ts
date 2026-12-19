// Collect the handlers registered by main.ts without starting the Devvit runtime.
import type { TriggerContext, TriggerEvent } from "@devvit/public-api";
export { EventSource } from "@devvit/protos/types/devvit/events/v1alpha/events.js";

type Handler = (event: object, context: TriggerContext) => void | Promise<void>;
export const triggers = new Map<TriggerEvent, Handler>();

export const Devvit = {
  configure() {},
  addSettings() {},
  addTrigger({ event, onEvent }: { event: TriggerEvent; onEvent: Handler }) {
    triggers.set(event, onEvent);
  },
};

export const SettingScope = {
  Installation: "installation",
  App: "app",
};

export default Devvit;
