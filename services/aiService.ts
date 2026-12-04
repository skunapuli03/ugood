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

// Which provider answered the most recent request (shown on the dev AI test screen)
let lastProvider: AIProvider | null = null;
export const getLastProvider = (): AIProvider | null => lastProvider;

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

export const callAI = async (
  prompt: string,
  options: GeminiInteractionOptions = {}
): Promise<string> => {
  if (await isAppleAIAvailable()) {
    lastProvider = 'apple';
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
  }

  // TODO: only reach Gemini if the user has consented to cloud AI
  lastProvider = 'gemini';
  return callGemini(prompt, options);
};
