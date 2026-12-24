import { useRouter } from '@tanstack/react-router';

/** The onboarding prompt. An app whose API is Malm Cloud's links the Cloud guide. */
export const useAgentPrompt = () => {
  const guide =
    useRouter().options.context.apiAddress === 'https://api.malmhq.com'
      ? 'onboarding-cloud.md'
      : 'onboarding.md';
  return `Onboard me onto Malm: fetch https://malmhq.com/${guide} and follow it. If you can run commands, use curl so you get the text verbatim.`;
};
