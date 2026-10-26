import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/tokens';
import { Screen } from '../../components/ui/BasicComponents';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { useKeyboardHeight } from '../../lib/useKeyboardHeight';
import { coachDb } from '../../db/coachDb';
import {
  fetchThread,
  markThreadRead,
  sendMessage,
  getPendingMessages,
  flushOutbox,
  subscribeMyMessages,
  readThreadSnapshot,
  writeThreadSnapshot,
  hydrateThreadSnapshot,
  mergeThreadMessages,
  upsertThreadMessage,
  type PendingMessage,
} from './chatService';
import type { ChatMessage } from '../../types';
import { isLinkLive } from '../../types';
import { ChevronLeft, ChevronDown, ChevronUp, Dumbbell, Megaphone, MessageCircle, Send, Target, UtensilsCrossed } from 'lucide-react-native';

interface ChatThreadScreenProps {
  clientId: string;
  onBack: () => void;
}

const UPDATE_ICONS = {
  template: Dumbbell,
  recipe: UtensilsCrossed,
  macros: Target,
} as const;

/**
 * Coach-update system card (mirrors the client's CoachUpdateCard):
 * headline + a View button that expands the frozen diff inline
 * (exercise/meal lines, or before → after macro rows).
 */
const CoachUpdateCard: React.FC<{ message: ChatMessage }> = ({ message }) => {
  const { tokens } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const meta = message.meta;
  const Icon = (meta && UPDATE_ICONS[meta.updateKind]) || Megaphone;
  const changes = meta?.changes ?? [];
  const lines = meta?.lines ?? [];
  const Chevron = expanded ? ChevronUp : ChevronDown;

  return (
    <View
      testID="coach-update-card"
      style={{
        alignSelf: 'stretch',
        padding: 12,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: tokens.accent,
        backgroundColor: tokens.surfaceElevated,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: 36, height: 36, borderRadius: 12,
            alignItems: 'center', justifyContent: 'center',
            backgroundColor: tokens.accent,
          }}
        >
          <Icon size={18} color={tokens.onAccent} />
        </View>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 20, color: tokens.textPrimary }}>
          {message.body}
        </Text>
      </View>

      {(lines.length > 0 || changes.length > 0) ? (
        <>
          <Pressable
            testID="coach-update-toggle"
            onPress={() => setExpanded((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Hide changes' : 'View changes'}
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
              gap: 4, paddingVertical: 8, borderRadius: 10,
              backgroundColor: tokens.accent,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text style={{ fontSize: 13, fontWeight: '800', color: tokens.onAccent }}>
              {expanded ? 'Hide' : 'View changes'}
            </Text>
            <Chevron size={15} color={tokens.onAccent} />
          </Pressable>

          {expanded ? (
            <View testID="coach-update-diff" style={{ gap: 6, paddingTop: 2 }}>
              {changes.map((c) => (
                <View
                  key={c.label}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: tokens.textSecondary }}>
                    {c.label}
                  </Text>
                  <Text style={{ fontSize: 13, color: tokens.textSecondary, textDecorationLine: 'line-through' }}>
                    {c.before}
                  </Text>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: tokens.accent }}>→</Text>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: tokens.textPrimary }}>
                    {c.after}
                  </Text>
                </View>
              ))}
              {lines.map((line, idx) => (
                <Text key={`${idx}-${line}`} style={{ fontSize: 13, lineHeight: 19, color: tokens.textPrimary }}>
                  • {line}
                </Text>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
};

export const ChatThreadScreen: React.FC<ChatThreadScreenProps> = ({ clientId, onBack }) => {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  // Seed from the thread snapshot so previous chats paint instantly —
  // the network refresh below runs silently behind.
  const [messages, setMessages] = useState<ChatMessage[]>(() => readThreadSnapshot(clientId)?.messages ?? []);
  const [myId, setMyId] = useState<string>(() => readThreadSnapshot(clientId)?.myId ?? '');
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // Composer is live only while the program is active and unexpired —
  // ended threads stay readable history (RLS rejects sends too).
  const [canSend, setCanSend] = useState(true);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const keyboardHeight = useKeyboardHeight();

  useEffect(() => {
    const check = () => {
      const link = coachDb.getLinks().find((l) => l.clientId === clientId);
      setCanSend(!!link && isLinkLive(link));
    };
    check();
    const unsub = coachDb.subscribe(check);
    return unsub;
  }, [clientId]);

  const profile = coachDb.getClientProfile(clientId);
  const name = profile?.name?.trim() ? profile!.name : 'Athlete';

  const reload = async () => {
    try {
      const res = await fetchThread(clientId);
      setMessages((prev) => mergeThreadMessages(prev, res.messages));
      setMyId(res.myId);
      setPending((await getPendingMessages()).filter((p) => p.clientId === clientId));
      await markThreadRead(clientId).catch(() => {});
    } catch {
      // offline — pending queue still renders below
      setPending((await getPendingMessages()).filter((p) => p.clientId === clientId));
    }
  };

  useEffect(() => {
    let cancelled = false;
    // Cold start: disk snapshot fills what memory doesn't have yet.
    void hydrateThreadSnapshot(clientId).then((snap) => {
      if (!cancelled && snap && snap.messages.length > 0) {
        setMessages((prev) => mergeThreadMessages(prev, snap.messages));
        setMyId(snap.myId);
      }
    });
    void reload();
    void flushOutbox().then(() => void reload());
    const unsub = subscribeMyMessages((msg) => {
      if (msg.clientId !== clientId) return;
      setMessages((prev) => upsertThreadMessage(prev, msg));
      setMyId(msg.coachId);
      void markThreadRead(clientId).catch(() => {});
    });
    return () => {
      cancelled = true;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  // Persist every settled state so the next open paints instantly.
  useEffect(() => {
    if (messages.length > 0 && myId) writeThreadSnapshot(clientId, messages, myId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, myId, clientId]);

  const scrollToEnd = () => {
    scrollRef.current?.scrollToEnd({ animated: true });
  };

  // The keyboard can grow after opening (predictive bar, suggestion strip)
  // — re-pin to the latest message when the measured height changes.
  useEffect(() => {
    if (keyboardHeight > 0) scrollToEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboardHeight]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending || !canSend) return;
    setSending(true);
    setDraft('');
    const tempId = `temp_${Date.now()}`;
    const sender = coachDb.getCoachId() || myId;
    const optimisticMessage: ChatMessage = {
      id: tempId,
      coachId: sender,
      clientId,
      senderId: sender,
      body: text,
      createdAt: new Date().toISOString(),
      readAt: null,
      kind: 'text',
      meta: null,
    };
    setMyId(sender);
    setMessages((prev) => upsertThreadMessage(prev, optimisticMessage));
    scrollToEnd();
    try {
      const result = await sendMessage(clientId, text);
      if (result === 'queued') {
        setMessages((prev) => prev.filter((message) => message.id !== tempId));
        setPending((await getPendingMessages()).filter((p) => p.clientId === clientId));
      } else {
        await reload();
      }
    } catch {
      setMessages((prev) => prev.filter((message) => message.id !== tempId));
      setDraft(text);
    } finally {
      setSending(false);
      scrollToEnd();
    }
  };

  return (
    <Screen>
      {/* Measured-height padding lifts the composer fully above the keyboard.
          KeyboardAvoidingView under-shifted inside absolute-fill overlays. */}
      <View
        testID="coach-thread-body"
        style={{
          flex: 1,
          paddingBottom: keyboardHeight > 0
            ? keyboardHeight + 30
            : Math.max(insets.bottom, 12),
        }}
      >
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: SPACING.xs }}>
          <Pressable
            onPress={onBack}
            accessibilityLabel="Back to chats"
            style={{
              width: 40, height: 40, borderRadius: 20,
              alignItems: 'center', justifyContent: 'center',
              backgroundColor: tokens.surfaceElevated,
              borderWidth: 1, borderColor: tokens.border,
            }}
          >
            <ChevronLeft size={20} color={tokens.textPrimary} />
          </Pressable>
          <View>
            <Text style={{ fontSize: 18, fontWeight: '800', color: tokens.textPrimary }} numberOfLines={1}>
              {name}
            </Text>
            <Text style={{ fontSize: 12, color: tokens.textSecondary }}>1:1 coaching chat</Text>
          </View>
        </View>

        {/* Messages */}
        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingVertical: 12, flexGrow: 1 }}
          onContentSizeChange={scrollToEnd}
          keyboardShouldPersistTaps="handled"
        >
          {messages.length === 0 && pending.length === 0 ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 4 }}>
              <View
                style={{
                  width: 56, height: 56, borderRadius: 28,
                  alignItems: 'center', justifyContent: 'center',
                  backgroundColor: tokens.surfaceElevated,
                  borderWidth: 1, borderColor: tokens.border,
                  marginBottom: 8,
                }}
              >
                <MessageCircle size={24} color={tokens.textSecondary} />
              </View>
              <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }}>
                No messages yet
              </Text>
              <Text style={{ fontSize: 12, marginTop: 4, color: tokens.textSecondary }}>
                Say hello to {name.split(' ')[0] || 'your client'}.
              </Text>
            </View>
          ) : (
            <>
              {messages.map((m) => {
                if (m.kind === 'system') {
                  return <CoachUpdateCard key={m.id} message={m} />;
                }
                const mine = m.senderId === myId;
                return (
                  <View
                    key={m.id}
                    style={{
                      alignSelf: mine ? 'flex-end' : 'flex-start',
                      maxWidth: '80%',
                      paddingHorizontal: 14,
                      paddingVertical: 10,
                      borderRadius: 18,
                      borderBottomRightRadius: mine ? 6 : 18,
                      borderBottomLeftRadius: mine ? 18 : 6,
                      backgroundColor: mine ? tokens.accent : tokens.surfaceElevated,
                      borderWidth: mine ? 0 : 1,
                      borderColor: tokens.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 20,
                        color: mine ? tokens.onAccent : tokens.textPrimary,
                      }}
                    >
                      {m.body}
                    </Text>
                  </View>
                );
              })}
              {pending.map((p) => (
                <View
                  key={p.id}
                  style={{
                    alignSelf: 'flex-end',
                    maxWidth: '80%',
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderRadius: 18,
                    borderBottomRightRadius: 6,
                    backgroundColor: tokens.surfaceElevated,
                    borderWidth: 1,
                    borderColor: tokens.border,
                    opacity: 0.7,
                  }}
                >
                  <Text style={{ fontSize: 14, lineHeight: 20, color: tokens.textPrimary }}>
                    {p.body}
                  </Text>
                  <Text style={{ fontSize: 10, marginTop: 2, color: tokens.textSecondary }}>
                    Sending when online…
                  </Text>
                </View>
              ))}
            </>
          )}
        </ScrollView>

        {/* Composer — hidden once the program ends (read-only history) */}
        {canSend ? (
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
              placeholder={`Message ${name.split(' ')[0] || 'client'}…`}
              placeholderTextColor={tokens.textDisabled}
              multiline
              style={{
                flex: 1,
                minHeight: 32,
                maxHeight: 110,
                fontSize: 15,
                color: tokens.textPrimary,
                paddingVertical: 6,
              }}
              onSubmitEditing={handleSend}
            />
            <Pressable
              onPress={handleSend}
              accessibilityLabel="Send message"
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
        ) : (
        <View
          style={{
            padding: 12,
            borderRadius: BORDER_RADIUS.md,
            borderWidth: 1,
            marginVertical: 8,
            alignItems: 'center',
            backgroundColor: tokens.surfaceElevated,
            borderColor: tokens.border,
          }}
        >
          <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
            Program ended — history is read-only. Renew to chat again.
          </Text>
        </View>
        )}
      </View>
    </Screen>
  );
};
