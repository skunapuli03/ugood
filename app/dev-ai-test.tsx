/**
 * Dev-only AI test screen. Open with: npx uri-scheme open ugood://dev-ai-test --ios
 * Shows Apple Intelligence availability and runs each AI function against sample entries,
 * reporting which provider answered and how long it took. Redirects away in production builds.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
    View,
    Text,
    TextInput,
    StyleSheet,
    TouchableOpacity,
    ScrollView,
    ActivityIndicator,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { colors, spacing, borderRadius } from '../utils/theme';
import { getAppleAIAvailability, getLastProvider } from '../services/aiService';
import {
    generateInsights,
    generatePatternAnalysis,
    generateMoodTrendTips,
    generatePatternObservation,
    generateForYouCards,
    generateMoodStrategy,
} from '../services/offlineAI';
import { BackgroundProcessor } from '../services/backgroundProcessor';
import { JournalEntry } from '../store/journalStore';
import { useUserStore } from '../store/userStore';

const SAMPLE_ENTRIES: JournalEntry[] = [
    { content: 'I froze up in the team meeting again and spent all night replaying what I should have said.', mood: 'Anxious', daysAgo: 1 },
    { content: 'Went for a long walk after work and actually felt clear-headed for the first time this week.', mood: 'Calm', daysAgo: 2 },
    { content: 'Stayed up scrolling until 2am even though I promised myself I would sleep early.', mood: 'Tired', daysAgo: 3 },
    { content: 'Called my sister and we laughed about old stuff. I forget how much that helps.', mood: 'Happy', daysAgo: 4 },
    { content: 'Another deadline slipped. I keep saying yes to things I do not have time for.', mood: 'Stressed', daysAgo: 5 },
].map((e, i) => {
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

interface TestResult {
    name: string;
    provider: string;
    ms: number;
    output: string;
}

export default function DevAITestScreen() {
    const router = useRouter();
    const userId = useUserStore((s) => s.user?.id);
    const [availability, setAvailability] = useState('checking...');
    const [entryText, setEntryText] = useState(SAMPLE_ENTRIES[0].content);
    const [mood, setMood] = useState('Anxious');
    const [running, setRunning] = useState<string | null>(null);
    const [results, setResults] = useState<TestResult[]>([]);
    const scrollRef = useRef<ScrollView>(null);

    useEffect(() => {
        getAppleAIAvailability().then(setAvailability);
    }, []);

    if (!__DEV__) return <Redirect href="/" />;

    const run = async (name: string, fn: () => Promise<unknown>) => {
        setRunning(name);
        const start = Date.now();
        let output: string;
        try {
            const value = await fn();
            output = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
        } catch (e: any) {
            output = `ERROR: ${e?.message ?? String(e)}`;
        }
        const result = { name, provider: getLastProvider() ?? 'none', ms: Date.now() - start, output };
        // Append and scroll down so the newest result is visible below the buttons
        setResults((prev) => [...prev, result]);
        setRunning(null);
    };

    const tests: { name: string; fn: () => Promise<unknown> }[] = [
        { name: 'generateInsights', fn: () => generateInsights(entryText, mood, SAMPLE_ENTRIES) },
        { name: 'generatePatternAnalysis', fn: () => generatePatternAnalysis(SAMPLE_ENTRIES, 'Anxious, Stressed') },
        {
            name: 'generateMoodTrendTips',
            fn: () => generateMoodTrendTips(
                [{ label: 'Anxious', percentage: 40 }, { label: 'Stressed', percentage: 30 }],
                SAMPLE_ENTRIES
            ),
        },
        { name: 'generatePatternObservation', fn: () => generatePatternObservation(SAMPLE_ENTRIES) },
        { name: 'generateForYouCards', fn: () => generateForYouCards(SAMPLE_ENTRIES) },
        { name: 'generateMoodStrategy', fn: () => generateMoodStrategy(mood, SAMPLE_ENTRIES) },
    ];

    const runBackgroundPipeline = () => run('BackgroundProcessor.runPipeline', async () => {
        if (!userId) throw new Error('Sign in first: the pipeline uses your real entries');
        // Clear the 12-hour cooldown so the pipeline actually runs
        await AsyncStorage.removeItem('ugood_pipeline_last_run');
        await BackgroundProcessor.runPipeline(userId);
        return 'Pipeline finished. Check the Metro logs for per-step output.';
    });

    return (
        <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
            <View style={styles.header}>
                <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
                    <Ionicons name="arrow-back" size={24} color={colors.light.text} />
                </TouchableOpacity>
                <Text style={styles.title}>AI Test (dev only)</Text>
            </View>

            <ScrollView
                ref={scrollRef}
                contentContainerStyle={styles.content}
                onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
            >
                <View style={styles.card}>
                    <Text style={styles.label}>Apple Intelligence availability</Text>
                    <Text style={[styles.value, availability === 'available' && styles.ok]}>{availability}</Text>
                    <TouchableOpacity onPress={() => getAppleAIAvailability().then(setAvailability)}>
                        <Text style={styles.link}>Re-check</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.card}>
                    <Text style={styles.label}>Test entry</Text>
                    <TextInput style={styles.input} value={entryText} onChangeText={setEntryText} multiline />
                    <Text style={styles.label}>Mood</Text>
                    <TextInput style={styles.input} value={mood} onChangeText={setMood} />
                </View>

                {tests.map((t) => (
                    <TouchableOpacity
                        key={t.name}
                        style={styles.button}
                        disabled={running !== null}
                        onPress={() => run(t.name, t.fn)}
                    >
                        <Text style={styles.buttonText}>{t.name}</Text>
                        {running === t.name && <ActivityIndicator />}
                    </TouchableOpacity>
                ))}

                <TouchableOpacity style={styles.button} disabled={running !== null} onPress={runBackgroundPipeline}>
                    <Text style={styles.buttonText}>Run background pipeline now</Text>
                    {running === 'BackgroundProcessor.runPipeline' && <ActivityIndicator />}
                </TouchableOpacity>

                {results.map((r, i) => (
                    <View key={`${r.name}-${i}`} style={styles.card}>
                        <Text style={styles.label}>
                            {r.name} · {r.provider} · {r.ms} ms
                        </Text>
                        <Text style={styles.output} selectable>{r.output}</Text>
                    </View>
                ))}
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
    link: {
        color: colors.light.accent,
        fontWeight: '600',
    },
    input: {
        borderWidth: 1,
        borderColor: colors.light.border,
        borderRadius: borderRadius.sm,
        padding: spacing.sm,
        color: colors.light.text,
    },
    button: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: colors.light.primary,
        borderRadius: borderRadius.md,
        padding: spacing.md,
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
