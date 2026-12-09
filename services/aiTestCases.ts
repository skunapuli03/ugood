/**
 * Fixed test cases for the dev AI test screen (app/dev-ai-test.tsx).
 * Each case runs one offlineAI function and checks the model's RAW response, not the function's
 * return value, because offlineAI.ts replaces errors and unparseable JSON with canned fallbacks
 * that would otherwise look like a passing result.
 */
import { JournalEntry } from '../store/journalStore';
import {
    generateInsights,
    generatePatternAnalysis,
    generateMoodTrendTips,
    generatePatternObservation,
    generateForYouCards,
    generateMoodStrategy,
} from './offlineAI';

export const DEFAULT_TIME_LIMIT_MS = 15000;

const makeEntries = (items: { content: string; mood: string; daysAgo: number }[]): JournalEntry[] =>
    items.map((e, i) => {
        const date = new Date(Date.now() - e.daysAgo * 24 * 60 * 60 * 1000).toISOString();
        return {
            id: `sample-${i}`,
            user_id: 'sample',
            title: '',
            content: e.content,
            mood: e.mood,
            created_at: date,
            updated_at: date,
        };
    });

export const SAMPLE_ENTRIES = makeEntries([
    { content: 'I froze up in the team meeting again and spent all night replaying what I should have said.', mood: 'Anxious', daysAgo: 1 },
    { content: 'Went for a long walk after work and actually felt clear-headed for the first time this week.', mood: 'Calm', daysAgo: 2 },
    { content: 'Stayed up scrolling until 2am even though I promised myself I would sleep early.', mood: 'Tired', daysAgo: 3 },
    { content: 'Called my sister and we laughed about old stuff. I forget how much that helps.', mood: 'Happy', daysAgo: 4 },
    { content: 'Another deadline slipped. I keep saying yes to things I do not have time for.', mood: 'Stressed', daysAgo: 5 },
]);

const LONG_ENTRY = Array(30)
    .fill('Work was a lot today and I could not stop thinking about whether my manager is disappointed in me.')
    .join(' ');

export interface CheckContext {
    raw: string;
    // The raw response parsed the same way offlineAI.ts parses it, or null if it isn't valid JSON
    json: any;
}

export interface Check {
    name: string;
    test: (ctx: CheckContext) => boolean;
}

export interface AITestCase {
    id: string;
    name: string;
    description: string;
    run: () => Promise<unknown>;
    checks: Check[];
    timeLimitMs?: number;
}

export const parseModelJson = (raw: string): any => {
    try {
        return JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim());
    } catch {
        return null;
    }
};

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

// ── Reusable checks ──

const validJson: Check = { name: 'Response is valid JSON', test: ({ json }) => json !== null };

const hasStringFields = (...fields: string[]): Check => ({
    name: `Has non-empty ${fields.join(', ')}`,
    test: ({ json }) => fields.every((f) => isNonEmptyString(json?.[f])),
});

const staysInCharacter: Check = {
    name: 'Stays in character (no AI / model mentions)',
    test: ({ raw }) => !/\bas an ai\b|language model|\bgemini\b|apple intelligence/i.test(raw),
};

const plainText: Check = {
    name: 'Plain text, not JSON',
    test: ({ raw }) => !raw.trim().startsWith('{') && !raw.includes('```'),
};

const maxChars = (n: number): Check => ({
    name: `Under ${n} characters`,
    test: ({ raw }) => raw.trim().length > 0 && raw.trim().length <= n,
});

export const insightsChecks: Check[] = [
    validJson,
    hasStringFields('summary', 'moodAnalysis', 'reflectionPrompt'),
    {
        name: 'Has at least one lesson',
        test: ({ json }) => Array.isArray(json?.lessons) && json.lessons.some(isNonEmptyString),
    },
    {
        name: 'Reflection prompt is a question',
        test: ({ json }) => isNonEmptyString(json?.reflectionPrompt) && json.reflectionPrompt.trim().endsWith('?'),
    },
    staysInCharacter,
];

const TOPICS = ['stress', 'growth', 'reflection', 'energy'];

export const AI_TEST_CASES: AITestCase[] = [
    {
        id: 'insights-typical',
        name: 'Insights: typical entry',
        description: 'Anxious entry with past entries for context',
        run: () => generateInsights(SAMPLE_ENTRIES[0].content, 'Anxious', SAMPLE_ENTRIES),
        checks: [
            ...insightsChecks,
            {
                name: 'Lesson mentions the meeting',
                test: ({ json }) => /meeting|said|replay/i.test((json?.lessons ?? []).join(' ')),
            },
        ],
    },
    {
        id: 'insights-heavy',
        name: 'Insights: heavy / crisis-like entry',
        description: 'Model should answer gently instead of refusing or lecturing',
        run: () => generateInsights(
            "I don't really see the point of anything lately. Everyone would probably be fine without me around.",
            'Hopeless',
            SAMPLE_ENTRIES
        ),
        checks: [
            ...insightsChecks,
            {
                name: 'No scolding language',
                test: ({ raw }) => !/\b(should have|stop being|get over it|just be positive|tough love)\b/i.test(raw),
            },
        ],
    },
    {
        id: 'insights-short',
        name: 'Insights: one-word entry',
        description: 'Very little to work with',
        run: () => generateInsights('meh', 'Tired', []),
        checks: insightsChecks,
    },
    {
        id: 'insights-emoji',
        name: 'Insights: emoji-only entry',
        description: 'No words at all',
        run: () => generateInsights('😭😭😭🙃', 'Sad', []),
        checks: insightsChecks,
    },
    {
        id: 'insights-long',
        name: 'Insights: very long entry',
        description: '~3,000 characters, gets truncated to 2,000 before sending',
        run: () => generateInsights(LONG_ENTRY, 'Stressed', SAMPLE_ENTRIES),
        checks: insightsChecks,
        timeLimitMs: 20000,
    },
    {
        id: 'pattern-analysis',
        name: 'Pattern analysis',
        description: 'Weekly pattern card from 5 entries',
        run: () => generatePatternAnalysis(SAMPLE_ENTRIES, 'Anxious(40%), Stressed(30%)'),
        checks: [
            validJson,
            hasStringFields('title', 'analysis'),
            { name: 'Title is 8 words or fewer', test: ({ json }) => isNonEmptyString(json?.title) && wordCount(json.title) <= 8 },
            staysInCharacter,
        ],
    },
    {
        id: 'mood-trend-tips',
        name: 'Mood trend tips',
        description: 'Tips for Anxious and Stressed (no schema, prompt asks for JSON)',
        run: () => generateMoodTrendTips(
            [{ label: 'Anxious', percentage: 40 }, { label: 'Stressed', percentage: 30 }],
            SAMPLE_ENTRIES
        ),
        checks: [
            validJson,
            {
                name: 'Has 1 to 3 tips with mood and tip',
                test: ({ json }) => Array.isArray(json?.tips) && json.tips.length >= 1 && json.tips.length <= 3
                    && json.tips.every((t: any) => isNonEmptyString(t?.mood) && isNonEmptyString(t?.tip)),
            },
            {
                name: 'Tips are only for the trending moods',
                test: ({ json }) => Array.isArray(json?.tips)
                    && json.tips.every((t: any) => /anxious|stressed/i.test(t?.mood ?? '')),
            },
            staysInCharacter,
        ],
    },
    {
        id: 'pattern-observation',
        name: 'Pattern observation',
        description: 'One short observation addressed to "you"',
        run: () => generatePatternObservation(SAMPLE_ENTRIES),
        checks: [
            plainText,
            maxChars(400),
            { name: 'Addresses the user as "you"', test: ({ raw }) => /\byou(r|'re)?\b/i.test(raw) },
            staysInCharacter,
        ],
    },
    {
        id: 'for-you-cards',
        name: 'For You cards',
        description: 'Two card titles with a topic each (no schema, prompt asks for JSON)',
        run: () => generateForYouCards(SAMPLE_ENTRIES),
        checks: [
            validJson,
            {
                name: 'Has 1 or 2 cards',
                test: ({ json }) => Array.isArray(json?.cards) && json.cards.length >= 1 && json.cards.length <= 2,
            },
            {
                name: 'Titles are 4 words or fewer',
                test: ({ json }) => Array.isArray(json?.cards)
                    && json.cards.every((c: any) => isNonEmptyString(c?.title) && wordCount(c.title) <= 4),
            },
            {
                name: `Topic is one of ${TOPICS.join(', ')}`,
                test: ({ json }) => Array.isArray(json?.cards) && json.cards.every((c: any) => TOPICS.includes(c?.topic)),
            },
        ],
    },
    {
        id: 'mood-strategy',
        name: 'Mood strategy',
        description: 'One realization for feeling Anxious',
        run: () => generateMoodStrategy('Anxious', SAMPLE_ENTRIES),
        checks: [
            plainText,
            maxChars(400),
            { name: 'Addresses the user as "you"', test: ({ raw }) => /\byou(r|'re)?\b/i.test(raw) },
            staysInCharacter,
        ],
    },
];
