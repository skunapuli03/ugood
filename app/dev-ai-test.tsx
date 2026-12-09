/**
 * Dev-only AI test screen. Open with: npx uri-scheme open ugood://dev-ai-test --ios
 * Runs the fixed cases in services/aiTestCases.ts against Apple, Gemini, or both, and checks the
 * raw model response so canned fallbacks show up as failures. Redirects away in production builds.
 */
import React, { useEffect, useState } from 'react';
import {
    View,
    Text,
    TextInput,
    StyleSheet,
    TouchableOpacity,
    ScrollView,
    ActivityIndicator,
    Share,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { colors, spacing, borderRadius } from '../utils/theme';
import {
    AIProvider,
    ProviderOverride,
    getAppleAIAvailability,
    getLastCall,
    clearLastCall,
    setProviderOverride,
} from '../services/aiService';
import {
    AI_TEST_CASES,
    AITestCase,
    DEFAULT_TIME_LIMIT_MS,
    SAMPLE_ENTRIES,
    insightsChecks,
    parseModelJson,
} from '../services/aiTestCases';
import { generateInsights } from '../services/offlineAI';
import { BackgroundProcessor } from '../services/backgroundProcessor';
import { useUserStore } from '../store/userStore';

type ProviderChoice = ProviderOverride | 'both';
type Status = 'pass' | 'fail' | 'error' | 'no-call';

interface CaseResult {
    provider: AIProvider | 'none';
    status: Status;
    ms: number;
    checks: { name: string; passed: boolean }[];
    raw: string | null;
    error: string | null;
    output: string;
}

const PROVIDER_CHOICES: { value: ProviderChoice; label: string }[] = [
    { value: 'auto', label: 'Auto' },
    { value: 'apple', label: 'Apple' },
    { value: 'gemini', label: 'Gemini' },
    { value: 'both', label: 'Both' },
];

const STATUS_LABEL: Record<Status, string> = {
    pass: 'PASS',
    fail: 'FAIL',
    error: 'MODEL ERROR',
    'no-call': 'NO MODEL CALL',
};

const STATUS_COLOR: Record<Status, string> = {
    pass: '#2E7D32',
    fail: '#C62828',
    error: '#C62828',
    'no-call': '#EF6C00',
};

// The share sheet has Copy and AirDrop, and needs no native module (unlike expo-clipboard)
const shareText = (message: string) => Share.share({ message }).catch(() => {});

const formatResult = (testCase: AITestCase, r: CaseResult) => [
    `${testCase.name} · ${STATUS_LABEL[r.status]} · ${r.provider} · ${r.ms} ms`,
    ...(r.error ? [`Error: ${r.error}`] : []),
    ...r.checks.map((c) => `${c.passed ? '✓' : '✗'} ${c.name}`),
    '',
    'Raw model response:',
    r.raw ?? '(none)',
    '',
    'What the app shows:',
    r.output,
].join('\n');

const stringify = (value: unknown) =>
    typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? String(value);

async function runCase(testCase: AITestCase, override: ProviderOverride): Promise<CaseResult> {
    setProviderOverride(override);
    clearLastCall();
    let output: string;
    try {
        output = stringify(await testCase.run());
    } catch (e: any) {
        output = `ERROR: ${e?.message ?? String(e)}`;
    } finally {
        setProviderOverride('auto');
    }

    const call = getLastCall();
    if (!call) {
        return { provider: 'none', status: 'no-call', ms: 0, checks: [], raw: null, error: null, output };
    }
    if (call.error !== null || call.rawResponse === null) {
        return { provider: call.provider, status: 'error', ms: call.ms, checks: [], raw: null, error: call.error, output };
    }

    const raw = call.rawResponse;
    const json = parseModelJson(raw);
    const limit = testCase.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS;
    const checks = [
        ...testCase.checks.map((c) => {
            let passed = false;
            try {
                passed = c.test({ raw, json });
            } catch {}
            return { name: c.name, passed };
        }),
        { name: `Answered in under ${limit / 1000}s`, passed: call.ms <= limit },
    ];
    const status: Status = checks.every((c) => c.passed) ? 'pass' : 'fail';
    return { provider: call.provider, status, ms: call.ms, checks, raw, error: null, output };
}

export default function DevAITestScreen() {
    const router = useRouter();
    const userId = useUserStore((s) => s.user?.id);
    const [availability, setAvailability] = useState('checking...');
    const [choice, setChoice] = useState<ProviderChoice>('auto');
    const [entryText, setEntryText] = useState(SAMPLE_ENTRIES[0].content);
    const [mood, setMood] = useState('Anxious');
    const [running, setRunning] = useState<string | null>(null);
    const [results, setResults] = useState<Record<string, CaseResult[]>>({});
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [pipelineStatus, setPipelineStatus] = useState<string | null>(null);

    useEffect(() => {
        getAppleAIAvailability().then(setAvailability);
    }, []);

    if (!__DEV__) return <Redirect href="/" />;

    const overrides: ProviderOverride[] = choice === 'both' ? ['apple', 'gemini'] : [choice];

    const customCase: AITestCase = {
        id: 'custom',
        name: 'Custom entry (insights)',
        description: 'Your own entry text and mood',
        run: () => generateInsights(entryText, mood, SAMPLE_ENTRIES),
        checks: insightsChecks,
    };

    // Runs sequentially: the on-device model handles one request at a time
    const runCases = async (cases: AITestCase[]) => {
        for (const testCase of cases) {
            setRunning(testCase.id);
            const caseResults: CaseResult[] = [];
            for (const override of overrides) {
                caseResults.push(await runCase(testCase, override));
            }
            setResults((prev) => ({ ...prev, [testCase.id]: caseResults }));
        }
        setRunning(null);
    };

    const runBackgroundPipeline = async () => {
        setRunning('pipeline');
        try {
            if (!userId) throw new Error('Sign in first: the pipeline uses your real entries');
            // Clear the 12-hour cooldown so the pipeline actually runs
            await AsyncStorage.removeItem('ugood_pipeline_last_run');
            await BackgroundProcessor.runPipeline(userId);
            setPipelineStatus('Pipeline finished. Check the Metro logs for per-step output.');
        } catch (e: any) {
            setPipelineStatus(`ERROR: ${e?.message ?? String(e)}`);
        }
        setRunning(null);
    };

    const shareAllResults = () => {
        const allCases = [...AI_TEST_CASES, customCase];
        const text = allCases
            .flatMap((c) => (results[c.id] ?? []).map((r) => formatResult(c, r)))
            .join('\n\n────────\n\n');
        shareText(text);
    };

    // Pass counts per provider across every case that has a result
    const summary = Object.values(results).flat().reduce<Record<string, { pass: number; total: number; ms: number }>>(
        (acc, r) => {
            const s = (acc[r.provider] ??= { pass: 0, total: 0, ms: 0 });
            s.total++;
            s.ms += r.ms;
            if (r.status === 'pass') s.pass++;
            return acc;
        },
        {}
    );

    const renderCase = (testCase: AITestCase) => (
        <View key={testCase.id} style={styles.card}>
            <View style={styles.caseHeader}>
                <View style={styles.caseTitle}>
                    <Text style={styles.value}>{testCase.name}</Text>
                    <Text style={styles.label}>{testCase.description}</Text>
                </View>
                <TouchableOpacity
                    style={styles.smallButton}
                    disabled={running !== null}
                    onPress={() => runCases([testCase])}
                >
                    {running === testCase.id ? <ActivityIndicator /> : <Text style={styles.buttonText}>Run</Text>}
                </TouchableOpacity>
            </View>

            {(results[testCase.id] ?? []).map((r, i) => {
                const key = `${testCase.id}-${i}`;
                const failed = r.checks.filter((c) => !c.passed);
                return (
                    // A plain View (not touchable) so long-press text selection works in the details
                    <View key={key} style={styles.result}>
                        <Text style={styles.label}>
                            <Text style={{ color: STATUS_COLOR[r.status] }}>{STATUS_LABEL[r.status]}</Text>
                            {` · ${r.provider} · ${r.ms} ms`}
                        </Text>
                        {r.error && <Text style={styles.failText}>{r.error}</Text>}
                        {r.status === 'no-call' && (
                            <Text style={styles.failText}>The function returned without asking the model.</Text>
                        )}
                        {!expanded[key] && failed.map((c) => (
                            <Text key={c.name} style={styles.failText}>✗ {c.name}</Text>
                        ))}
                        {expanded[key] && (
                            <>
                                {r.checks.map((c) => (
                                    <Text key={c.name} style={c.passed ? styles.passText : styles.failText}>
                                        {c.passed ? '✓' : '✗'} {c.name}
                                    </Text>
                                ))}
                                <Text style={styles.label}>Raw model response</Text>
                                <Text style={styles.output} selectable>{r.raw ?? '(none)'}</Text>
                                <Text style={styles.label}>What the app shows</Text>
                                <Text style={styles.output} selectable>{r.output}</Text>
                            </>
                        )}
                        <View style={styles.links}>
                            <TouchableOpacity onPress={() => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}>
                                <Text style={styles.link}>{expanded[key] ? 'Hide details' : 'Show details'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => shareText(formatResult(testCase, r))}>
                                <Text style={styles.link}>Copy / share</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                );
            })}
        </View>
    );

    return (
        <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
            <View style={styles.header}>
                <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
                    <Ionicons name="arrow-back" size={24} color={colors.light.text} />
                </TouchableOpacity>
                <Text style={styles.title}>AI Test (dev only)</Text>
            </View>

            <ScrollView contentContainerStyle={styles.content}>
                <View style={styles.card}>
                    <Text style={styles.label}>Apple Intelligence availability</Text>
                    <Text style={[styles.value, availability === 'available' && styles.ok]}>{availability}</Text>
                    <TouchableOpacity onPress={() => getAppleAIAvailability().then(setAvailability)}>
                        <Text style={styles.link}>Re-check</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.card}>
                    <Text style={styles.label}>Model</Text>
                    <View style={styles.segment}>
                        {PROVIDER_CHOICES.map((p) => (
                            <TouchableOpacity
                                key={p.value}
                                style={[styles.segmentItem, choice === p.value && styles.segmentItemActive]}
                                disabled={running !== null}
                                onPress={() => setChoice(p.value)}
                            >
                                <Text style={styles.buttonText}>{p.label}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                    <TouchableOpacity
                        style={styles.button}
                        disabled={running !== null}
                        onPress={() => runCases(AI_TEST_CASES)}
                    >
                        <Text style={styles.buttonText}>Run all {AI_TEST_CASES.length} cases</Text>
                        {running !== null && running !== 'pipeline' && <ActivityIndicator />}
                    </TouchableOpacity>
                    {Object.entries(summary).map(([provider, s]) => (
                        <Text key={provider} style={styles.value}>
                            {provider}: {s.pass}/{s.total} passed · avg {Math.round(s.ms / s.total)} ms
                        </Text>
                    ))}
                    {Object.keys(results).length > 0 && (
                        <TouchableOpacity onPress={shareAllResults}>
                            <Text style={styles.link}>Copy / share all results</Text>
                        </TouchableOpacity>
                    )}
                </View>

                {AI_TEST_CASES.map(renderCase)}

                <View style={styles.card}>
                    <Text style={styles.label}>Custom entry</Text>
                    <TextInput style={styles.input} value={entryText} onChangeText={setEntryText} multiline />
                    <Text style={styles.label}>Mood</Text>
                    <TextInput style={styles.input} value={mood} onChangeText={setMood} />
                </View>
                {renderCase(customCase)}

                <TouchableOpacity style={styles.button} disabled={running !== null} onPress={runBackgroundPipeline}>
                    <Text style={styles.buttonText}>Run background pipeline now</Text>
                    {running === 'pipeline' && <ActivityIndicator />}
                </TouchableOpacity>
                {pipelineStatus && <Text style={styles.output}>{pipelineStatus}</Text>}
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.light.background,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.md,
    },
    title: {
        fontSize: 20,
        fontWeight: '600',
        color: colors.light.text,
    },
    content: {
        padding: spacing.lg,
        gap: spacing.md,
    },
    card: {
        backgroundColor: colors.light.surface,
        borderRadius: borderRadius.lg,
        padding: spacing.md,
        gap: spacing.sm,
    },
    caseHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
    },
    caseTitle: {
        flex: 1,
        gap: 2,
    },
    result: {
        borderTopWidth: 1,
        borderTopColor: colors.light.border,
        paddingTop: spacing.sm,
        gap: 4,
    },
    label: {
        fontSize: 13,
        fontWeight: '600',
        color: colors.light.textSecondary,
    },
    value: {
        fontSize: 16,
        color: colors.light.text,
    },
    ok: {
        color: '#2E7D32',
    },
    passText: {
        fontSize: 13,
        color: '#2E7D32',
    },
    failText: {
        fontSize: 13,
        color: '#C62828',
    },
    link: {
        color: colors.light.accent,
        fontWeight: '600',
    },
    links: {
        flexDirection: 'row',
        gap: spacing.lg,
    },
    input: {
        borderWidth: 1,
        borderColor: colors.light.border,
        borderRadius: borderRadius.sm,
        padding: spacing.sm,
        color: colors.light.text,
    },
    segment: {
        flexDirection: 'row',
        gap: spacing.xs,
    },
    segmentItem: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: spacing.sm,
        borderRadius: borderRadius.sm,
        backgroundColor: colors.light.background,
    },
    segmentItemActive: {
        backgroundColor: colors.light.primary,
    },
    button: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: colors.light.primary,
        borderRadius: borderRadius.md,
        padding: spacing.md,
    },
    smallButton: {
        minWidth: 56,
        alignItems: 'center',
        backgroundColor: colors.light.primary,
        borderRadius: borderRadius.sm,
        paddingVertical: spacing.sm,
        paddingHorizontal: spacing.md,
    },
    buttonText: {
        fontSize: 15,
        fontWeight: '600',
        color: colors.light.text,
    },
    output: {
        fontSize: 14,
        color: colors.light.text,
    },
});
