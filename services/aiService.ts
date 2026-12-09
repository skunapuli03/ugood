/**
 * AI router for UGood
 * Uses Apple's on-device Foundation Model (Apple Intelligence) when available, so journal
 * text never leaves the device. Falls back to Gemini on Android, older iPhones, and web.
 */
import { Platform } from 'react-native';
import { apple } from '@react-native-ai/apple';
import { generateText, Output, jsonSchema } from 'ai';
import { callGemini, ADAPTIVE_PAST_SELF_INSTRUCTIONS, GeminiInteractionOptions } from './geminiService';

export type AIProvider = 'apple' | 'gemini';
export type ProviderOverride = AIProvider | 'auto';

// What the most recent callAI() did, so the dev AI test screen can tell real model output
// apart from the canned fallbacks in offlineAI.ts (which swallow errors and bad JSON).
export interface AICallRecord {
  provider: AIProvider;
  rawResponse: string | null;
  error: string | null;
  ms: number;
}

let lastCall: AICallRecord | null = null;
export const getLastCall = (): AICallRecord | null => lastCall;
export const clearLastCall = () => { lastCall = null; };

// Dev-only: force a provider so the test screen can compare models on the same input
let providerOverride: ProviderOverride = 'auto';
export const setProviderOverride = (override: ProviderOverride) => {
  if (__DEV__) providerOverride = override;
};

export const getAppleAIAvailability = async (): Promise<string> => {
  if (Platform.OS !== 'ios') return 'unsupportedPlatform';
  try {
    const { availability } = await apple.getModelInfo();
    return availability;
  } catch {
    return 'unsupportedOS'; // getModelInfo() rejects with UNSUPPORTED_OS before iOS 26
  }
};

export const isAppleAIAvailable = async (): Promise<boolean> => {
  return (await getAppleAIAvailability()) === 'available';
};

const pickProvider = async (): Promise<AIProvider> => {
  if (providerOverride === 'apple') {
    const availability = await getAppleAIAvailability();
    if (availability !== 'available') throw new Error(`Apple Intelligence unavailable (${availability})`);
    return 'apple';
  }
  if (providerOverride === 'gemini') return 'gemini';
  return (await isAppleAIAvailable()) ? 'apple' : 'gemini';
};

const callApple = async (prompt: string, options: GeminiInteractionOptions): Promise<string> => {
  const system = options.systemInstruction || ADAPTIVE_PAST_SELF_INSTRUCTIONS;

  // Errors (e.g. guardrail refusals) propagate to the canned fallbacks in offlineAI.ts
  // rather than silently sending the entry to Gemini.
  if (options.schema) {
    const result = await generateText({
      model: apple(),
      system,
      prompt,
      output: Output.object({ schema: jsonSchema(options.schema as any) }),
    });
    // Return a JSON string so the existing parse code in offlineAI.ts keeps working
    return JSON.stringify(result.output);
  }

  const { text } = await generateText({ model: apple(), system, prompt });
  return text;
};

export const callAI = async (
  prompt: string,
  options: GeminiInteractionOptions = {}
): Promise<string> => {
  const start = Date.now();
  let provider: AIProvider = providerOverride === 'auto' ? 'gemini' : providerOverride;
  try {
    provider = await pickProvider();
    // TODO: only reach Gemini if the user has consented to cloud AI
    const response = provider === 'apple'
      ? await callApple(prompt, options)
      : await callGemini(prompt, options);
    lastCall = { provider, rawResponse: response, error: null, ms: Date.now() - start };
    return response;
  } catch (e: any) {
    lastCall = { provider, rawResponse: null, error: e?.message ?? String(e), ms: Date.now() - start };
    throw e;
  }
};
