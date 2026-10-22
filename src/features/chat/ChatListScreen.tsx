import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { ChevronRight, MessageCircle } from 'lucide-react-native';
import { useTheme } from '../../theme/tokens';
import {
  Screen,
  Card,
  Input,
} from '../../components/ui/BasicComponents';
import { SPACING } from '../../theme/spacing';
import { coachDb } from '../../db/coachDb';
import {
  fetchAllMessages,
  groupThreads,
  flushOutbox,
  subscribeMyMessages,
  readThreadsSnapshot,
  writeThreadsSnapshot,
  hydrateThreadsSnapshot,
  type ChatThread,
} from './chatService';

const initialsOf = (name?: string) => {
  const first = name?.trim().split(' ')[0] || '';
  if (!first) return 'AT';
  return first.slice(0, 2).toUpperCase();
};

function relTime(iso?: string | null): string {
  if (!iso) return '';
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

interface ChatListScreenProps {
  onOpenThread: (clientId: string) => void;
}

export const ChatListScreen: React.FC<ChatListScreenProps> = ({ onOpenThread }) => {
  const { tokens } = useTheme();
  const [, setDbTick] = useState(0);
  // Seed from the threads snapshot so the list paints instantly.
  const [threads, setThreads] = useState<ChatThread[]>(() => {
    const snap = readThreadsSnapshot();
    return snap ? groupThreads(snap.messages, snap.myId) : [];
  });
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const unsub = coachDb.subscribe(() => setDbTick((t) => t + 1));
    return unsub;
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await flushOutbox();
      const { messages, myId } = await fetchAllMessages();
      setThreads(groupThreads(messages, myId));
      writeThreadsSnapshot(messages, myId);
    } catch {
      // offline — cached threads still render below
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    // Cold start: disk snapshot fills what memory doesn't have yet.
    void hydrateThreadsSnapshot().then((snap) => {
      if (!cancelled && snap) setThreads(groupThreads(snap.messages, snap.myId));
    });
    void refresh();
    const unsub = subscribeMyMessages(() => {
      void refresh();
    });
    return () => {
      cancelled = true;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeIds = coachDb.getActiveClientIds();
  const threadByClient = new Map(threads.map((t) => [t.clientId, t]));

  const rows = activeIds
    .map((clientId) => {
      const profile = coachDb.getClientProfile(clientId);
      const thread = threadByClient.get(clientId) ?? null;
      return {
        clientId,
        name: profile?.name?.trim() ? profile!.name : 'Athlete',
        thread,
      };
    })
    .sort((a, b) => {
      const au = a.thread?.unreadCount || 0;
      const bu = b.thread?.unreadCount || 0;
      if (au !== bu) return bu - au;
      return (a.thread?.lastMessage?.createdAt || '') < (b.thread?.lastMessage?.createdAt || '') ? 1 : -1;
    });

  const q = search.trim().toLowerCase();
  const filtered = q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.sectionGap, paddingBottom: 96, paddingTop: SPACING.md }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={tokens.textSecondary} />
        }
      >
        <View>
          <Text style={{ fontSize: 24, fontWeight: '800', letterSpacing: -0.5, color: tokens.textPrimary }}>
            Chat
          </Text>
          <Text style={{ fontSize: 12, marginTop: 2, color: tokens.textSecondary }}>
            {activeIds.length} conversation{activeIds.length === 1 ? '' : 's'}
          </Text>
        </View>

        <Card style={{ gap: SPACING.elementGap }}>
          {activeIds.length > 3 && (
            <Input placeholder="Search conversations…" value={search} onChange={setSearch} />
          )}
          {filtered.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 20, gap: 4 }}>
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
                {activeIds.length === 0 ? 'No clients yet' : 'No matches'}
              </Text>
              <Text style={{ fontSize: 12, marginTop: 4, textAlign: 'center', color: tokens.textSecondary }}>
                {activeIds.length === 0
                  ? 'Pair with a client on the Home tab to start chatting.'
                  : 'Try a different name.'}
              </Text>
            </View>
          ) : (
            filtered.map(({ clientId, name, thread }, idx) => (
              <Pressable
                key={clientId}
                onPress={() => onOpenThread(clientId)}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <View
                  style={{
                    flexDirection: 'row', alignItems: 'center', gap: 12,
                    paddingVertical: 10,
                    borderTopWidth: idx === 0 ? 0 : 1,
                    borderTopColor: tokens.border,
                  }}
                >
                  <View
                    style={{
                      width: 48, height: 48, borderRadius: 24,
                      alignItems: 'center', justifyContent: 'center',
                      backgroundColor: tokens.accent,
                    }}
                  >
                    <Text style={{ fontWeight: '800', fontSize: 16, color: tokens.onAccent }}>
                      {initialsOf(name)}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={{ fontSize: 15, fontWeight: '800', color: tokens.textPrimary }} numberOfLines={1}>
                        {name}
                      </Text>
                      <Text style={{ fontSize: 11, color: tokens.textSecondary }}>
                        {relTime(thread?.lastMessage?.createdAt)}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                      <Text style={{ fontSize: 13, color: tokens.textSecondary, flex: 1 }} numberOfLines={1}>
                        {thread?.lastMessage
                          ? thread.lastMessage.body
                          : 'Say hello to start the conversation'}
                      </Text>
                      {(thread?.unreadCount || 0) > 0 && (
                        <View
                          style={{
                            minWidth: 20, height: 20, borderRadius: 10,
                            backgroundColor: tokens.accent,
                            alignItems: 'center', justifyContent: 'center',
                            paddingHorizontal: 6, marginLeft: 8,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '800', color: tokens.onAccent }}>
                            {thread!.unreadCount}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                  <ChevronRight size={18} color={tokens.textDisabled} />
                </View>
              </Pressable>
            ))
          )}
        </Card>
      </ScrollView>
    </Screen>
  );
};
