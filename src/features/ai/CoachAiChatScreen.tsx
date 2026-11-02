import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Send, Sparkles } from 'lucide-react-native';
import { Screen } from '../../components/ui/BasicComponents';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { useTheme } from '../../theme/tokens';
import { useKeyboardHeight } from '../../lib/useKeyboardHeight';
import { CoachAiError, postCoachAiChatStream, type CoachAiMessage } from './coachAiService';

interface CoachAiChatScreenProps {
  clientId: string;
  clientName: string;
  onBack: () => void;
}

const STARTERS = [
  'Summarize their recent workouts',
  'Compare training with the assigned plan',
  'Review nutrition against targets',
  'What should we focus on next?',
];

export const CoachAiChatScreen: React.FC<CoachAiChatScreenProps> = ({
  clientId,
  clientName,
  onBack,
}) => {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const [messages, setMessages] = useState<CoachAiMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const scrollToEnd = () => scrollRef.current?.scrollToEnd({ animated: true });

  const send = async (value = draft) => {
    const content = value.trim();
    if (!content || sending) return;
    const userMessage: CoachAiMessage = { role: 'user', content, id: `user_${Date.now()}` };
    const assistantMessage: CoachAiMessage = { role: 'assistant', content: '', id: `assistant_${Date.now()}` };
    const nextMessages = [...messages, userMessage];
    setMessages([...nextMessages, assistantMessage]);
    setDraft('');
    setError(null);
    setSending(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await postCoachAiChatStream(
        clientId,
        nextMessages.slice(-39),
        (text) => {
          assistantMessage.content += text;
          if (mountedRef.current) setMessages([...nextMessages, { ...assistantMessage }]);
        },
        controller.signal
      );
      if (!mountedRef.current) return;
      if (!assistantMessage.content) {
        setError('The AI Coach returned an empty response. Try rephrasing.');
        setMessages(nextMessages);
      }
    } catch (requestError) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setMessages((current) => current.filter((message) => message.id !== assistantMessage.id));
      setError(requestError instanceof CoachAiError
        ? requestError.message
        : 'Could not reach Coach AI. Check your connection and try again.');
    } finally {
      abortRef.current = null;
      if (mountedRef.current) {
        setSending(false);
        scrollToEnd();
      }
    }
  };

  return (
    <Screen>
      <View
        style={{
          flex: 1,
          paddingBottom: keyboardHeight > 0 ? keyboardHeight + 20 : Math.max(insets.bottom, 12),
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: SPACING.xs }}>
          <Pressable
            onPress={onBack}
            accessibilityLabel="Back to client details"
            style={{
              width: 40, height: 40, borderRadius: 20,
              alignItems: 'center', justifyContent: 'center',
              backgroundColor: tokens.surfaceElevated,
              borderWidth: 1, borderColor: tokens.border,
            }}
          >
            <ChevronLeft size={20} color={tokens.textPrimary} />
          </Pressable>
          <View
            style={{
              width: 36, height: 36, borderRadius: 18,
              alignItems: 'center', justifyContent: 'center',
              backgroundColor: tokens.accent,
            }}
          >
            <Sparkles size={18} color={tokens.onAccent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: tokens.textPrimary }}>
              AI Coach
            </Text>
            <Text style={{ fontSize: 12, color: tokens.textSecondary }} numberOfLines={1}>
              About {clientName}
            </Text>
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 10, paddingVertical: 12, flexGrow: 1 }}
          onContentSizeChange={scrollToEnd}
          keyboardShouldPersistTaps="handled"
        >
          {messages.length === 0 ? (
            <View style={{ flex: 1, justifyContent: 'center', gap: 14, paddingVertical: 30 }}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: tokens.textPrimary }}>
                Coach {clientName.split(' ')[0] || 'your client'} with better context.
              </Text>
              <Text style={{ fontSize: 14, lineHeight: 21, color: tokens.textSecondary }}>
                Ask about shared workout, nutrition, or body records. I’ll stick to recorded data and say when something isn’t available.
              </Text>
              <View style={{ gap: 8, marginTop: 4 }}>
                {STARTERS.map((starter) => (
                  <Pressable
                    key={starter}
                    onPress={() => void send(starter)}
                    disabled={sending}
                    style={{
                      paddingVertical: 11,
                      paddingHorizontal: 13,
                      borderRadius: BORDER_RADIUS.md,
                      borderWidth: 1,
                      borderColor: tokens.border,
                      backgroundColor: tokens.surfaceElevated,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '600', color: tokens.textPrimary }}>
                      {starter}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : messages.map((message, index) => (
            <View
              key={`${index}-${message.role}`}
              style={{
                alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '88%',
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 18,
                borderBottomRightRadius: message.role === 'user' ? 6 : 18,
                borderBottomLeftRadius: message.role === 'assistant' ? 6 : 18,
                backgroundColor: message.role === 'user' ? tokens.accent : tokens.surfaceElevated,
                borderWidth: message.role === 'user' ? 0 : 1,
                borderColor: tokens.border,
              }}
            >
              <Text
                selectable
                style={{
                  fontSize: 15,
                  lineHeight: 22,
                  color: message.role === 'user' ? tokens.onAccent : tokens.textPrimary,
                }}
              >
                {message.content || (sending && message.role === 'assistant' ? 'Thinking…' : '')}
              </Text>
            </View>
          ))}
          {error ? (
            <Text style={{ fontSize: 13, lineHeight: 18, color: tokens.destructive }}>{error}</Text>
          ) : null}
        </ScrollView>

        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingVertical: 8 }}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'flex-end',
              borderRadius: 22,
              borderWidth: 1,
              borderColor: tokens.border,
              backgroundColor: tokens.surfaceElevated,
              paddingLeft: 14,
              paddingRight: 6,
              paddingVertical: 6,
            }}
          >
            <TextInput
              value={draft}
              onChangeText={setDraft}
              onFocus={scrollToEnd}
              placeholder={`Ask about ${clientName.split(' ')[0] || 'your client'}…`}
              placeholderTextColor={tokens.textDisabled}
              multiline
              maxLength={2000}
              style={{
                flex: 1,
                minHeight: 32,
                maxHeight: 110,
                fontSize: 15,
                color: tokens.textPrimary,
                paddingVertical: 6,
              }}
              onSubmitEditing={() => void send()}
              blurOnSubmit={false}
              returnKeyType={Platform.OS === 'ios' ? 'default' : 'send'}
            />
            <Pressable
              onPress={() => void send()}
              accessibilityLabel="Send question to AI Coach"
              disabled={sending || !draft.trim()}
              style={({ pressed }) => ({
                width: 40, height: 40, borderRadius: 20,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: tokens.accent,
                opacity: pressed || sending || !draft.trim() ? 0.45 : 1,
              })}
            >
              <Send size={18} color={tokens.onAccent} />
            </Pressable>
          </View>
        </View>
      </View>
    </Screen>
  );
};
